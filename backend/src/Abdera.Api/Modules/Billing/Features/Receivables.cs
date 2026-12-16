using System.Security.Claims;
using System.Text.Json;
using Abdera.Api.Modules.Auth.Domain;
using Abdera.Api.Modules.Billing.Domain;
using Abdera.Api.Modules.Billing.Infrastructure;
using Abdera.Api.Modules.People.Domain;
using Abdera.Api.Shared;
using Microsoft.EntityFrameworkCore;

namespace Abdera.Api.Modules.Billing.Features;

// docs/07-api.md GET/POST /api/receivables. docs/04-permissions.md: aidat/tahsilat
// tamamen Admin - Teacher'ın hiçbir mali veriye erişimi yok, scoping gerekmez.
public static class Receivables
{
    public record CreateRequest(Guid EnrollmentId, string Period);
    public record PaymentSummary(
        Guid Id,
        decimal Amount,
        DateOnly PaymentDate,
        PaymentMethod Method,
        string? Reference,
        string? Note,
        string Kind = "Payment",
        Guid? CorrectsPaymentId = null,
        decimal? PreviousAmount = null,
        DateTimeOffset? RecordedAt = null,
        Guid? PrepayPlanId = null,
        int? PrepayPlanMonths = null,
        DateOnly? OriginalPaymentDate = null,
        string? DateCorrectionReason = null);
    public record ReceivableResponse(
        Guid Id, Guid EnrollmentId, string Period, decimal Amount, string Currency,
        DateOnly DueDate, ReceivableStatus Status, decimal TotalPaid, List<PaymentSummary> Payments,
        decimal BaseAmount, decimal DiscountPercent, string? DiscountReason, Guid? PrepayPlanId);

    public static void MapReceivables(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/receivables").RequireAuthorization(AuthorizationPolicies.AdminOnly);
        group.MapGet("", ListAsync);
        group.MapPost("", CreateAsync);
        group.MapPost("/{receivableId:guid}/cancel", CancelAsync);
    }

    private static async Task<IResult> ListAsync(ReceivableStatus? status, AbderaDbContext db)
    {
        var query = db.Receivables.AsQueryable();
        if (status is { } s) query = query.Where(r => r.Status == s);

        var receivables = await query.OrderByDescending(r => r.DueDate).ToListAsync();
        var totals = await ComputeTotalsPaidAsync(receivables.Select(r => r.Id), db);
        var payments = await ComputePaymentsAsync(receivables.Select(r => r.Id), db);

        return Results.Ok(receivables.Select(r => ToResponse(r, totals.GetValueOrDefault(r.Id), payments.GetValueOrDefault(r.Id) ?? [])));
    }

    private static async Task<IResult> CreateAsync(
        CreateRequest request, ClaimsPrincipal principal, AbderaDbContext db, IClock clock)
    {
        BillingPeriod.Parse(request.Period);

        if (await db.Receivables.AnyAsync(r => r.EnrollmentId == request.EnrollmentId && r.Period == request.Period))
            throw new ConflictException($"'{request.Period}' dönemi için bu kayda ait bir aidat zaten var.");

        var enrollment = await db.Enrollments.SingleOrDefaultAsync(e => e.Id == request.EnrollmentId)
            ?? throw new NotFoundException("Kurs kaydı bulunamadı.");

        var pricer = await TuitionPricer.LoadAsync(db);
        if (pricer.BillsByCycle(enrollment, request.Period))
            throw new ConflictException(TuitionPricer.CycleBilledMessage);
        // Mesaj ders türünü ve dönemi açıkça söyler: Aylık aidatlar ekranındaki "Bu ayın
        // aidatını aç" düğmesi bunu olduğu gibi gösterir, admin neyi düzelteceğini bilir.
        // Tarife dönemin İLK gününe göre seçilir (TuitionPricer.Price) - ay ortasında
        // yürürlüğe giren bir tarife o ayı kapsamaz.
        var priced = pricer.Price(enrollment, request.Period)
            ?? throw new ConflictException(pricer.MissingRateMessage(enrollment.CourseKind, request.Period));

        var now = clock.UtcNow;
        var receivable = Receivable.Create(
            enrollment.Id, priced.Rate.Id, request.Period, priced.Breakdown,
            priced.Rate.Currency, pricer.DueDateFor(request.Period), now);

        db.Receivables.Add(receivable);
        db.AuditLogs.Add(AuditLog.Record(
            AuthContext.GetUserId(principal), "receivable.created", nameof(Receivable), receivable.Id, now,
            afterJson: JsonSerializer.Serialize(new
            {
                period = receivable.Period,
                baseAmount = receivable.BaseAmount,
                discountPercent = receivable.DiscountPercent,
                amount = receivable.Amount,
                currency = receivable.Currency,
                enrollmentId = receivable.EnrollmentId,
            })));

        await db.SaveChangesAsync();

        return Results.Created($"/api/receivables/{receivable.Id}", ToResponse(receivable, 0, []));
    }

    private static async Task<IResult> CancelAsync(Guid receivableId, ClaimsPrincipal principal, AbderaDbContext db, IClock clock)
    {
        var receivable = await db.Receivables.SingleOrDefaultAsync(r => r.Id == receivableId)
            ?? throw new NotFoundException("Aidat bulunamadı.");

        // Kısmi ödenmiş aidat iptal edilirse alınan para karttan ve veli panelinden kaybolurdu;
        // önce ödeme geri alınır (PaymentCorrections), sonra aidat iptal edilir.
        var totalPaid = (await ComputeTotalsPaidAsync([receivableId], db)).GetValueOrDefault(receivableId);
        if (totalPaid > 0m)
            throw new ConflictException("Üzerinde ödeme bulunan bir aidat iptal edilemez. Önce ödemeyi geri alın.");

        var previousStatus = receivable.Status;
        receivable.Cancel(clock.UtcNow);
        if (previousStatus != receivable.Status)
        {
            db.AuditLogs.Add(AuditLog.Record(
                AuthContext.GetUserId(principal), "receivable.cancelled", nameof(Receivable), receivable.Id, clock.UtcNow,
                beforeJson: JsonSerializer.Serialize(new { period = receivable.Period, amount = receivable.Amount, status = previousStatus.ToString() }),
                afterJson: JsonSerializer.Serialize(new { status = receivable.Status.ToString() })));
        }
        await db.SaveChangesAsync();

        var payments = await ComputePaymentsAsync([receivableId], db);
        return Results.Ok(ToResponse(receivable, totalPaid, payments.GetValueOrDefault(receivableId) ?? []));
    }

    internal static async Task<Dictionary<Guid, decimal>> ComputeTotalsPaidAsync(IEnumerable<Guid> receivableIds, AbderaDbContext db)
    {
        var ids = receivableIds.ToList();
        var payments = await db.Payments.Where(payment => ids.Contains(payment.ReceivableId)).ToListAsync();
        var effectiveAmounts = await ComputeEffectivePaymentAmountsAsync(payments.Select(payment => payment.Id), db);
        return payments
            .GroupBy(payment => payment.ReceivableId)
            .ToDictionary(
                group => group.Key,
                group => group.Sum(payment => effectiveAmounts.GetValueOrDefault(payment.Id, payment.Amount)));
    }

    internal static async Task<Dictionary<Guid, decimal>> ComputeEffectivePaymentAmountsAsync(
        IEnumerable<Guid> paymentIds,
        AbderaDbContext db)
    {
        var ids = paymentIds.Distinct().ToList();
        var payments = await db.Payments.Where(payment => ids.Contains(payment.Id)).ToListAsync();
        var corrections = await db.PaymentCorrections
            .Where(correction => ids.Contains(correction.PaymentId))
            .OrderBy(correction => correction.CreatedAt)
            .ThenBy(correction => correction.Id)
            .ToListAsync();
        return payments.ToDictionary(
            payment => payment.Id,
            payment => corrections.LastOrDefault(correction => correction.PaymentId == payment.Id)?.CorrectedAmount ?? payment.Amount);
    }

    // Ödemenin etkin tarihi: en son tarih düzeltmesi, yoksa girildiği tarih (PaymentDateCorrection).
    internal static async Task<Dictionary<Guid, DateOnly>> ComputeEffectivePaymentDatesAsync(
        IEnumerable<Guid> paymentIds,
        AbderaDbContext db)
    {
        var ids = paymentIds.Distinct().ToList();
        var payments = await db.Payments.Where(payment => ids.Contains(payment.Id))
            .Select(payment => new { payment.Id, payment.PaymentDate })
            .ToListAsync();
        var corrections = await LatestDateCorrectionsAsync(ids, db);
        return payments.ToDictionary(
            payment => payment.Id,
            payment => corrections.TryGetValue(payment.Id, out var correction) ? correction.CorrectedDate : payment.PaymentDate);
    }

    private static async Task<Dictionary<Guid, PaymentDateCorrection>> LatestDateCorrectionsAsync(List<Guid> paymentIds, AbderaDbContext db)
    {
        var corrections = await db.PaymentDateCorrections
            .Where(correction => paymentIds.Contains(correction.PaymentId))
            .ToListAsync();
        return corrections
            .GroupBy(correction => correction.PaymentId)
            .ToDictionary(group => group.Key, group => group.OrderBy(item => item.CreatedAt).ThenBy(item => item.Id).Last());
    }

    internal static async Task<Dictionary<Guid, List<PaymentSummary>>> ComputePaymentsAsync(IEnumerable<Guid> receivableIds, AbderaDbContext db)
    {
        var ids = receivableIds.ToList();
        var stored = await db.Payments
            .Where(p => ids.Contains(p.ReceivableId))
            .ToListAsync();
        var paymentIds = stored.Select(payment => payment.Id).ToList();
        var dateCorrections = await LatestDateCorrectionsAsync(paymentIds, db);
        DateOnly EffectiveDate(Payment payment) =>
            dateCorrections.TryGetValue(payment.Id, out var correction) ? correction.CorrectedDate : payment.PaymentDate;
        var payments = stored
            .OrderByDescending(EffectiveDate)
            .ThenByDescending(p => p.CreatedAt)
            .ToList();
        var corrections = await db.PaymentCorrections
            .Where(correction => paymentIds.Contains(correction.PaymentId))
            .OrderByDescending(correction => correction.CreatedAt)
            .ThenByDescending(correction => correction.Id)
            .ToListAsync();
        return payments
            .GroupBy(p => p.ReceivableId)
            .ToDictionary(g => g.Key, g => g.SelectMany(payment =>
            {
                var history = new List<PaymentSummary>
                {
                    new(
                        payment.Id, payment.Amount, EffectiveDate(payment), payment.Method, payment.Reference, payment.Note,
                        RecordedAt: payment.CreatedAt,
                        PrepayPlanId: payment.PrepayPlanId,
                        PrepayPlanMonths: payment.PrepayPlanMonths,
                        OriginalPaymentDate: dateCorrections.ContainsKey(payment.Id) ? payment.PaymentDate : null,
                        DateCorrectionReason: dateCorrections.TryGetValue(payment.Id, out var dateCorrection) ? dateCorrection.Reason : null),
                };
                history.AddRange(corrections
                    .Where(correction => correction.PaymentId == payment.Id)
                    .Select(correction => new PaymentSummary(
                        correction.Id,
                        correction.CorrectedAmount,
                        DateOnly.FromDateTime(correction.CreatedAt.UtcDateTime),
                        payment.Method,
                        payment.Reference,
                        correction.Reason,
                        "Correction",
                        payment.Id,
                        correction.PreviousAmount,
                        correction.CreatedAt,
                        payment.PrepayPlanId,
                        payment.PrepayPlanMonths)));
                return history;
            }).OrderByDescending(item => item.RecordedAt).ToList());
    }

    internal static ReceivableResponse ToResponse(Receivable r, decimal totalPaid, List<PaymentSummary> payments) =>
        new(r.Id, r.EnrollmentId, r.Period, r.Amount, r.Currency, r.DueDate, r.Status, totalPaid, payments,
            r.BaseAmount, r.DiscountPercent, r.DiscountReason, r.PrepayPlanId);
}
