using System.Security.Claims;
using Abdera.Api.Modules.Banking.Domain;
using Abdera.Api.Modules.Billing.Domain;
using Abdera.Api.Modules.Billing.Features;
using Abdera.Api.Modules.Messaging.Domain;
using Abdera.Api.Modules.People.Domain;
using Abdera.Api.Modules.Progress.Domain;
using Abdera.Api.Shared;
using Microsoft.EntityFrameworkCore;

namespace Abdera.Api.Modules.People.Features;

// Veli panelinin takvim/RSVP dışındaki salt-okunur görünümü. Bu uçlar, velinin kendi
// öğrenci ilişkisiyle sınırlı bir read model döndürür; admin/teacher endpoint'leri tekrar
// kullanılmaz çünkü onların yetki kapsamı veli oturumu için uygun değildir.
public static class GuardianPortalData
{
    public record GuardianReceivableResponse(
        Guid Id, string Period, decimal Amount, string Currency, DateOnly DueDate,
        ReceivableStatus Status, decimal TotalPaid, int? PrepayPlanMonths);

    public record GuardianEnrollmentBillingResponse(
        Guid EnrollmentId, Guid StudentId, string StudentName, string InstrumentName,
        string TeacherName, List<GuardianReceivableResponse> Receivables, GuardianCardResponse? Card = null);

    // Yöneticinin gördüğü delikli kartın veliye görünen özeti (docs/10-decisions.md BC). Hesap
    // AttendanceCards'tadır; DueDate en eski ödenmemiş dönemin vadesidir. Kartı olmayan (grup dersi,
    // sayacı başlamamış) ya da bitmiş ve borcu kalmamış kayıtta null.
    public record GuardianCardResponse(
        int Number, int Filled, AttendanceCards.CardState State, decimal UnpaidAmount, string Currency, DateOnly? DueDate);

    public record GuardianMakeupCreditResponse(
        Guid Id, Guid StudentId, MakeupCreditEarnedReason EarnedReason,
        DateTimeOffset EarnedAt, DateTimeOffset ExpiresAt);

    public record GuardianVirtualIbanResponse(string Iban, string Provider);

    public record GuardianBillingResponse(
        List<GuardianEnrollmentBillingResponse> Enrollments,
        List<GuardianMakeupCreditResponse> MakeupCredits,
        GuardianVirtualIbanResponse? VirtualIban);

    public record GuardianMessageResponse(
        Guid Id, string Body, MessageDirection Direction, DateTimeOffset CreatedAt, DateTimeOffset? SentAt);

    public record GuardianProgressEntryResponse(
        Guid Id, DateTimeOffset LessonStartAt, string TeacherName, string InstrumentName,
        string? Practiced, string? ParentComment, string? Homework, string? NextGoal,
        string? PieceTitle, int? PieceDifficulty, string? PieceComposer,
        RepertoireStatus? PieceStatus, DateOnly? PieceTargetDate, string? PieceResourceUrl,
        DateTimeOffset CreatedAt);

    public record GuardianProgressResponse(
        Guid StudentId, int PresentCount, int AbsentCount, int ExcusedCount,
        List<GuardianProgressEntryResponse> Entries);

    public static void MapGuardianPortalData(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/guardian/me/billing", BillingAsync)
            .RequireAuthorization(AuthorizationPolicies.GuardianOnly);
        app.MapGet("/api/guardian/me/messages", MessagesAsync)
            .RequireAuthorization(AuthorizationPolicies.GuardianOnly);
        app.MapGet("/api/guardian/me/students/{studentId:guid}/progress", ProgressAsync)
            .RequireAuthorization(AuthorizationPolicies.GuardianOnly);
    }

    private static async Task<IResult> BillingAsync(
        ClaimsPrincipal principal, AbderaDbContext db, IClock clock)
    {
        var guardianId = AuthContext.GetUserId(principal);
        var studentIds = await db.StudentGuardians
            .Where(sg => sg.GuardianId == guardianId)
            .Select(sg => sg.StudentId)
            .ToListAsync();

        if (studentIds.Count == 0)
        {
            return Results.Ok(new GuardianBillingResponse([], [], null));
        }

        var enrollmentRows = await (
            from enrollment in db.Enrollments
            join student in db.Students on enrollment.StudentId equals student.Id
            join teacher in db.Teachers on enrollment.TeacherId equals teacher.Id
            join instrument in db.Instruments on enrollment.InstrumentId equals instrument.Id
            where studentIds.Contains(enrollment.StudentId)
            orderby student.LastName, student.FirstName, enrollment.StartedAt
            select new
            {
                enrollment.Id,
                enrollment.StudentId,
                enrollment.Status,
                StudentName = student.FirstName + " " + student.LastName,
                InstrumentName = instrument.Name,
                TeacherName = teacher.FirstName + " " + teacher.LastName,
            }).ToListAsync();

        var enrollmentIds = enrollmentRows.Select(row => row.Id).ToList();
        var receivables = await db.Receivables
            .Where(receivable => enrollmentIds.Contains(receivable.EnrollmentId))
            .OrderByDescending(receivable => receivable.DueDate)
            .ToListAsync();

        var receivableIds = receivables.Select(receivable => receivable.Id).ToList();
        var paidTotals = await Receivables.ComputeTotalsPaidAsync(receivableIds, db);
        var bulkPaymentMonths = (await db.Payments
            .Where(payment => receivableIds.Contains(payment.ReceivableId) && payment.PrepayPlanId != null)
            .Select(payment => new { payment.ReceivableId, payment.PrepayPlanMonths, payment.CreatedAt })
            .ToListAsync())
            .GroupBy(payment => payment.ReceivableId)
            .ToDictionary(
                group => group.Key,
                group => group.OrderByDescending(payment => payment.CreatedAt).First().PrepayPlanMonths);

        // Birebir kayıtta aidatın veliye görünen hâli yöneticinin kartındakiyle aynı olmalı (AD14, AD16):
        // sayaç ayından beri açılmış aylık aidat bir dönemi karşılar, vadesi o dönemin ilk dersinden 7
        // gün sonradır ve dönem başlamadıysa henüz borç değildir. Ham satır okunduğunda Ekim'i ödenmiş,
        // Eylül'ü 3. dönemi peşin karşılayan veli "Eylül 2026 - Son gün 1 Eylül - Gecikti" görüyordu.
        // Kartı olan kayıtta kartın dışında kalan açık aidat (sayaç öncesinden kalmış aylık aidat) de
        // gösterilmez: sayaç öncesi dersler karta sayılmaz ve borç açmaz, yönetici kartta borç görmez.
        // 24.09'da başlayıp sayacı 01.10'dan açılan öğrencinin ödenmemiş Eylül aidatı veliye borç diye
        // gidiyordu. Ödenmiş geçmiş görünmeye devam eder.
        var cardViews = new Dictionary<Guid, AttendanceCards.CycleReceivable>();
        var cards = new Dictionary<Guid, AttendanceCards.Card>();
        foreach (var enrollmentId in enrollmentIds)
        {
            var card = await AttendanceCards.LoadCardAsync(db, clock, enrollmentId);
            if (card?.CountingFrom is null) continue;
            cards[enrollmentId] = card;
            foreach (var view in card.Cycles.Select(cycle => cycle.Receivable).OfType<AttendanceCards.CycleReceivable>())
                cardViews[view.Id] = view;
        }

        GuardianReceivableResponse? ToResponse(Receivable receivable)
        {
            var status = receivable.Status;
            var dueDate = receivable.DueDate;
            if (cardViews.TryGetValue(receivable.Id, out var view))
            {
                // Dönemi başlamamış, ödenmemiş aidat kartta borç sayılmaz - veliye de gösterilmez.
                if (view.AccruedOn is null && view.Status != ReceivableStatus.Paid) return null;
                status = view.Status;
                dueDate = view.DueDate;
            }
            else if (cards.ContainsKey(receivable.EnrollmentId) && receivable.Status != ReceivableStatus.Paid)
            {
                return null;
            }

            return new GuardianReceivableResponse(
                receivable.Id,
                receivable.Period,
                receivable.Amount,
                receivable.Currency,
                dueDate,
                status,
                paidTotals.GetValueOrDefault(receivable.Id),
                bulkPaymentMonths.GetValueOrDefault(receivable.Id));
        }

        GuardianCardResponse? ToCard(Guid enrollmentId, bool active)
        {
            if (!cards.TryGetValue(enrollmentId, out var card) || (!active && card.UnpaidAmount == 0m)) return null;
            var oldestUnpaid = card.Cycles.Select(cycle => cycle.Receivable).FirstOrDefault(r =>
                r is { AccruedOn: not null } && r.Status is not (ReceivableStatus.Paid or ReceivableStatus.Cancelled));
            return new GuardianCardResponse(
                card.CurrentCycle, card.FilledInCurrent, card.State, card.UnpaidAmount, card.Currency, oldestUnpaid?.DueDate);
        }

        var billing = enrollmentRows.Select(enrollment => new GuardianEnrollmentBillingResponse(
            enrollment.Id,
            enrollment.StudentId,
            enrollment.StudentName,
            enrollment.InstrumentName,
            enrollment.TeacherName,
            receivables
                .Where(receivable => receivable.EnrollmentId == enrollment.Id)
                .Select(ToResponse)
                .OfType<GuardianReceivableResponse>()
                .OrderByDescending(receivable => receivable.DueDate)
                .ToList(),
            ToCard(enrollment.Id, enrollment.Status == EnrollmentStatus.Active)))
            .ToList();

        var now = clock.UtcNow;
        var makeupCredits = await db.MakeupCredits
            .Where(credit => studentIds.Contains(credit.StudentId) &&
                            credit.Status == MakeupCreditStatus.Available &&
                            credit.ExpiresAt >= now)
            .OrderBy(credit => credit.ExpiresAt)
            .Select(credit => new GuardianMakeupCreditResponse(
                credit.Id, credit.StudentId, credit.EarnedReason, credit.EarnedAt, credit.ExpiresAt))
            .ToListAsync();

        var virtualIban = await db.VirtualIbans
            .Where(iban => iban.GuardianId == guardianId && iban.Status == VirtualIbanStatus.Active)
            .Select(iban => new GuardianVirtualIbanResponse(iban.Iban, iban.Provider))
            .SingleOrDefaultAsync();

        return Results.Ok(new GuardianBillingResponse(billing, makeupCredits, virtualIban));
    }

    private static async Task<IResult> MessagesAsync(ClaimsPrincipal principal, AbderaDbContext db)
    {
        var guardianId = AuthContext.GetUserId(principal);
        var messages = await db.WhatsAppMessages
            .Where(message => message.GuardianId == guardianId && message.Direction == MessageDirection.Outbound)
            .OrderByDescending(message => message.CreatedAt)
            .Take(50)
            .Select(message => new GuardianMessageResponse(
                message.Id, message.BodySnapshot, message.Direction, message.CreatedAt, message.SentAt))
            .ToListAsync();

        return Results.Ok(messages);
    }

    private static async Task<IResult> ProgressAsync(
        Guid studentId, ClaimsPrincipal principal, AbderaDbContext db)
    {
        var guardianId = AuthContext.GetUserId(principal);
        var isLinked = await db.StudentGuardians
            .AnyAsync(link => link.GuardianId == guardianId && link.StudentId == studentId);
        if (!isLinked) throw new ForbiddenException("Bu öğrencinin gelişim bilgilerine erişemezsiniz.");

        var entries = await (
            from note in db.LessonNotes
            join lesson in db.Lessons on note.LessonId equals lesson.Id
            join teacher in db.Teachers on note.TeacherId equals teacher.Id
            join instrument in db.Instruments on lesson.InstrumentId equals instrument.Id
            where lesson.StudentId == studentId
            orderby note.CreatedAt descending
            select new GuardianProgressEntryResponse(
                note.Id, lesson.StartAt, teacher.FirstName + " " + teacher.LastName, instrument.Name,
                note.Practiced,
                note.ParentCommentApprovedAt != null ? note.ParentComment : null,
                note.Homework,
                note.NextGoal,
                note.PieceTitle,
                note.PieceDifficulty,
                note.PieceComposer,
                note.PieceStatus,
                note.PieceTargetDate,
                note.PieceResourceVisibleToGuardian ? note.PieceResourceUrl : null,
                note.CreatedAt))
            .Take(20)
            .ToListAsync();

        var attendance = await (
            from record in db.LessonAttendances
            join lesson in db.Lessons on record.LessonId equals lesson.Id
            where lesson.StudentId == studentId
            group record by record.Status into statusGroup
            select new { Status = statusGroup.Key, Count = statusGroup.Count() })
            .ToListAsync();

        return Results.Ok(new GuardianProgressResponse(
            studentId,
            attendance.Where(item => item.Status == Modules.Attendance.Domain.AttendanceStatus.Present).Sum(item => item.Count),
            attendance.Where(item => item.Status == Modules.Attendance.Domain.AttendanceStatus.Absent).Sum(item => item.Count),
            attendance.Where(item => item.Status == Modules.Attendance.Domain.AttendanceStatus.Excused).Sum(item => item.Count),
            entries));
    }
}
