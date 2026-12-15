using Abdera.Api.Modules.Billing.Domain;
using Abdera.Api.Modules.Messaging.Domain;
using Abdera.Api.Modules.Messaging.Features;
using Abdera.Api.Modules.People;
using Abdera.Api.Shared;
using Microsoft.EntityFrameworkCore;

namespace Abdera.Api.Modules.Billing.Features;

// docs/07-api.md POST /api/receivables/{id}/send-reminder - Phase 4'te Messaging henüz
// yokken ertelenmişti (docs/10-decisions.md), Phase 5 ile birlikte tamamlanıyor.
public static class SendPaymentReminder
{
    public record Response(bool Scheduled, ReminderScheduleOutcome Outcome);

    // Gönderimden önce yöneticiye veliye gidecek metnin aynısı gösterilir. Blocker doluysa
    // gönderim yapılamaz (veli yok / izin kapalı / şablon pasif) - pencere nedenini söyler.
    public record PreviewResponse(
        string? GuardianName, string? RecipientPhoneNumber, string? Body, string? Blocker,
        NotificationJobStatus? LastStatus, DateTimeOffset? LastSentAt);

    public static void MapSendPaymentReminder(this IEndpointRouteBuilder app)
    {
        app.MapPost("/api/receivables/{receivableId:guid}/send-reminder", HandleAsync)
            .RequireAuthorization(AuthorizationPolicies.AdminOnly);
        app.MapGet("/api/receivables/{receivableId:guid}/reminder-preview", PreviewAsync)
            .RequireAuthorization(AuthorizationPolicies.AdminOnly);
    }

    private static async Task<IResult> PreviewAsync(Guid receivableId, AbderaDbContext db, IClock clock)
    {
        var receivable = await db.Receivables.AsNoTracking().SingleOrDefaultAsync(r => r.Id == receivableId)
            ?? throw new NotFoundException("Aidat bulunamadı.");
        if (receivable.Status is ReceivableStatus.Paid or ReceivableStatus.Cancelled)
            throw new ConflictException("Ödenmiş veya iptal edilmiş aidat için hatırlatma gönderilemez.");

        var lastJob = await db.NotificationJobs.AsNoTracking().SingleOrDefaultAsync(j =>
            j.Type == NotificationJobType.PaymentReminder && j.ReferenceType == "receivable" && j.ReferenceId == receivable.Id);

        var enrollment = await db.Enrollments.AsNoTracking().SingleAsync(e => e.Id == receivable.EnrollmentId);
        var guardianId = await PrimaryGuardianResolver.ResolveAsync(db, enrollment.StudentId);
        var guardian = guardianId is { } id ? await db.Guardians.AsNoTracking().SingleOrDefaultAsync(g => g.Id == id) : null;
        if (guardian is null)
            return Results.Ok(new PreviewResponse(null, null, null, "Öğrenciye bağlı veli yok. Önce öğrenci künyesinden veli ekleyin.", lastJob?.Status, lastJob?.SentAt));

        var guardianName = $"{guardian.FirstName} {guardian.LastName}";
        var message = await NotificationMessageBuilder.BuildPaymentReminderAsync(receivable, guardian.FirstName, db, clock);
        var template = await db.MessageTemplates.AsNoTracking().SingleOrDefaultAsync(t => t.Name == message.TemplateName && t.IsActive);
        var body = template?.Render(message.Parameters);

        string? blocker = null;
        if (!guardian.NotificationConsent) blocker = "Velinin WhatsApp izni kapalı.";
        else if (template is null) blocker = "Aidat hatırlatması şablonu aktif değil.";

        return Results.Ok(new PreviewResponse(guardianName, guardian.PhoneNumber, body, blocker, lastJob?.Status, lastJob?.SentAt));
    }

    private static async Task<IResult> HandleAsync(
        Guid receivableId, AbderaDbContext db, IClock clock, INotificationScheduler scheduler)
    {
        var receivable = await db.Receivables.SingleOrDefaultAsync(r => r.Id == receivableId)
            ?? throw new NotFoundException("Aidat bulunamadı.");

        if (receivable.Status is ReceivableStatus.Paid or ReceivableStatus.Cancelled)
            throw new ConflictException("Ödenmiş veya iptal edilmiş aidat için hatırlatma gönderilemez.");

        var enrollment = await db.Enrollments.SingleAsync(e => e.Id == receivable.EnrollmentId);
        var primaryGuardianId = await PrimaryGuardianResolver.ResolveAsync(db, enrollment.StudentId);

        // Mesaj kaydın tüm açık borcunu yazar (ReminderDues): aynı kaydın başka bir aidatı için
        // bekleyen hatırlatma varsa ikinci bir job aynı toplamı veliye bir kez daha yollardı.
        var enrollmentReceivableIds = db.Receivables
            .Where(r => r.EnrollmentId == enrollment.Id && r.Id != receivable.Id)
            .Select(r => r.Id);
        var queuedForEnrollment = await db.NotificationJobs.AnyAsync(j =>
            j.Type == NotificationJobType.PaymentReminder && j.ReferenceType == "receivable"
            && (j.Status == NotificationJobStatus.Pending || j.Status == NotificationJobStatus.Processing)
            && enrollmentReceivableIds.Contains(j.ReferenceId));
        if (queuedForEnrollment)
            return Results.Ok(new Response(false, ReminderScheduleOutcome.AlreadyQueued));

        // Elle tetiklenen bir hatırlatma - A6 sessiz saat kontrolü yine de uygulanır
        // (NotificationDispatcher PaymentReminder tipini otomatik öteler).
        var outcome = primaryGuardianId is { } guardianId
            ? await scheduler.ScheduleRepeatableAsync(
                NotificationJobType.PaymentReminder, "receivable", receivable.Id, guardianId, clock.UtcNow)
            : ReminderScheduleOutcome.NoGuardian;

        await db.SaveChangesAsync();
        return Results.Ok(new Response(outcome == ReminderScheduleOutcome.Scheduled, outcome));
    }
}
