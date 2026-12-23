using System.Security.Claims;
using System.Text.Json;
using Abdera.Api.Modules.Auth.Domain;
using Abdera.Api.Modules.Billing.Domain;
using Abdera.Api.Modules.Billing.Features;
using Abdera.Api.Modules.Messaging.Features;
using Abdera.Api.Modules.Scheduling.Domain;
using Abdera.Api.Shared;
using Microsoft.EntityFrameworkCore;

namespace Abdera.Api.Modules.Scheduling.Features;

// Veli taleplerinin karar tarafı (Talepler ekranı, docs/10-decisions.md BI). Onay takvimi kendisi
// değiştirmez: iptal CancelLesson.ApplyAsync'ten, telafi MakeupCredits.PlanAsync'ten geçer - hak,
// hatırlatma, audit ve personel bildirimi oralarda tek yerdedir.
public static class GuardianLessonRequestDecisions
{
    public record DecisionRequest(string? Note);

    // Problem: talep bekliyor ama artık onaylanamaz (ders taşındı, hak bitti, saat doldu). Onay yine
    // de denenirse aynı neden 409 ile döner.
    public record RequestResponse(
        Guid Id, Guid StudentId, string StudentName, string GuardianName, GuardianLessonRequestKind Kind,
        DateTimeOffset StartAt, DateTimeOffset EndAt, string TeacherName, string InstrumentName,
        bool? EarnsMakeupCredit, DateTimeOffset? MakeupExpiresAt, string? Note, GuardianLessonRequestStatus Status,
        DateTimeOffset CreatedAt, string? Problem);

    public static void MapGuardianLessonRequestDecisions(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/guardian-lesson-requests").RequireAuthorization(AuthorizationPolicies.AdminOnly);
        group.MapGet("", ListPendingAsync);
        group.MapPost("/{requestId:guid}/approve", ApproveAsync);
        group.MapPost("/{requestId:guid}/reject", RejectAsync);
    }

    private static async Task<IResult> ListPendingAsync(AbderaDbContext db, IClock clock, IConfiguration config)
    {
        var rows = await GuardianLessonRequestRows.LoadAsync(
            db.GuardianLessonRequests.Where(r => r.Status == GuardianLessonRequestStatus.Pending), db);
        var studentIds = rows.Select(row => row.Request.StudentId).ToList();
        var guardianIds = rows.Select(row => row.Request.GuardianId).ToList();
        var creditIds = rows.Select(row => row.Request.MakeupCreditId).OfType<Guid>().ToList();
        var students = await db.Students.Where(s => studentIds.Contains(s.Id))
            .ToDictionaryAsync(s => s.Id, s => s.FirstName + " " + s.LastName);
        var guardians = await db.Guardians.Where(g => guardianIds.Contains(g.Id))
            .ToDictionaryAsync(g => g.Id, g => g.FirstName + " " + g.LastName);
        var credits = await db.MakeupCredits.AsNoTracking().Where(c => creditIds.Contains(c.Id)).ToDictionaryAsync(c => c.Id);

        var responses = new List<RequestResponse>(rows.Count);
        // En yakın ders önce: karar en çok ona yetişmeli.
        foreach (var row in rows.OrderBy(row => row.StartAt))
        {
            var credit = row.Request.MakeupCreditId is { } creditId ? credits[creditId] : null;
            responses.Add(new RequestResponse(
                row.Request.Id, row.Request.StudentId, students[row.Request.StudentId], guardians[row.Request.GuardianId],
                row.Request.Kind, row.StartAt, row.EndAt, row.TeacherName, row.InstrumentName,
                row.EarnsMakeupCredit(config), credit?.ExpiresAt, row.Request.Note, row.Request.Status, row.Request.CreatedAt,
                await FindProblemAsync(row, credit, db, clock)));
        }
        return Results.Ok(responses);
    }

    private static async Task<string?> FindProblemAsync(GuardianLessonRequestRow row, MakeupCredit? credit, AbderaDbContext db, IClock clock)
    {
        if (credit is null)
        {
            return row.LessonStatus switch
            {
                LessonStatus.Normal => null,
                LessonStatus.Completed => "Dersin yoklaması alınmış.",
                _ => "Ders bu saatte artık planlı değil.",
            };
        }
        if (credit.Status != MakeupCreditStatus.Available || credit.ExpiresAt <= clock.UtcNow) return "Telafi hakkı artık geçerli değil.";
        if (row.StartAt <= clock.UtcNow) return "İstenen saat geçti.";
        return await LessonConflictChecker.HasOverlapAsync(db, row.TeacherId, row.Request.StudentId, row.StartAt, row.EndAt)
            ? "Bu saat doldu."
            : null;
    }

    private static async Task<IResult> ApproveAsync(
        Guid requestId, ClaimsPrincipal principal, AbderaDbContext db, IClock clock, IConfiguration config,
        INotificationScheduler scheduler, IStaffNotifier staffNotifier)
    {
        var actorId = AuthContext.GetUserId(principal);
        // Kilit sırası: önce ders/telafi hakkı, sonra talep (GuardianLessonRequestCloser ile aynı).
        var target = await db.GuardianLessonRequests.AsNoTracking()
            .Where(r => r.Id == requestId)
            .Select(r => new { r.LessonId, r.MakeupCreditId })
            .SingleOrDefaultAsync()
            ?? throw new NotFoundException("Talep bulunamadı.");

        await using var transaction = await db.Database.BeginTransactionAsync();
        Lesson? lesson = null;
        if (target.LessonId is { } lessonId)
        {
            lesson = await db.Lessons
                .FromSqlInterpolated($"SELECT * FROM lessons WHERE id = {lessonId} FOR UPDATE")
                .SingleOrDefaultAsync();
        }
        else
        {
            await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM makeup_credits WHERE id = {target.MakeupCreditId} FOR UPDATE");
        }

        var request = await LockAsync(requestId, db);
        var now = clock.UtcNow;
        request.Approve(actorId, now);
        await GuardianLessonRequestCloser.ClearNotificationsAsync(db, request.Id, now);

        Guid resultLessonId;
        bool? earnedCredit = null;
        if (request.Kind == GuardianLessonRequestKind.Cancel)
        {
            if (lesson is not { Status: LessonStatus.Normal })
                throw new ConflictException("Ders bu saatte artık planlı değil; talebi reddedip veliyle konuşun.");
            earnedCredit = await CancelLesson.ApplyAsync(
                lesson,
                new CancelLesson.Request(CancelLesson.CancelledBy.Guardian, request.Note is null ? "Veli talebi" : $"Veli talebi: {request.Note}"),
                actorId, db, clock, config, scheduler, staffNotifier, notifyStaff: true, noticeGivenAt: request.CreatedAt);
            resultLessonId = lesson.Id;
        }
        else
        {
            var makeupLesson = await MakeupCredits.PlanAsync(
                request.MakeupCreditId!.Value,
                new MakeupCredits.UseRequest(
                    request.TeacherId!.Value, request.InstrumentId!.Value, request.ProposedStartAt!.Value,
                    (int)(request.ProposedEndAt!.Value - request.ProposedStartAt.Value).TotalMinutes),
                actorId, teacherScope: null, db, clock, scheduler, staffNotifier);
            resultLessonId = makeupLesson.Id;
        }

        db.AuditLogs.Add(AuditLog.Record(
            actorId, "guardian_lesson_request.approved", nameof(GuardianLessonRequest), request.Id, now,
            JsonSerializer.Serialize(new { Status = GuardianLessonRequestStatus.Pending.ToString() }),
            JsonSerializer.Serialize(new
            {
                Status = request.Status.ToString(), Kind = request.Kind.ToString(), request.GuardianId, request.StudentId,
                LessonId = resultLessonId, MakeupCreditEarned = earnedCredit,
            })));
        await db.SaveChangesAsync();
        await transaction.CommitAsync();
        await staffNotifier.FlushEmailsAsync();
        return Results.Ok(new { request.Id, request.Status, LessonId = resultLessonId, MakeupCreditEarned = earnedCredit });
    }

    private static async Task<IResult> RejectAsync(
        Guid requestId, DecisionRequest decision, ClaimsPrincipal principal, AbderaDbContext db, IClock clock)
    {
        await using var transaction = await db.Database.BeginTransactionAsync();
        var request = await LockAsync(requestId, db);
        var now = clock.UtcNow;
        var actorId = AuthContext.GetUserId(principal);
        request.Reject(actorId, decision.Note, now);
        await GuardianLessonRequestCloser.ClearNotificationsAsync(db, request.Id, now);
        db.AuditLogs.Add(AuditLog.Record(
            actorId, "guardian_lesson_request.rejected", nameof(GuardianLessonRequest), request.Id, now,
            JsonSerializer.Serialize(new { Status = GuardianLessonRequestStatus.Pending.ToString() }),
            JsonSerializer.Serialize(new { Status = request.Status.ToString(), request.GuardianId, request.StudentId, request.DecisionNote })));
        await db.SaveChangesAsync();
        await transaction.CommitAsync();
        return Results.Ok(new { request.Id, request.Status });
    }

    private static async Task<GuardianLessonRequest> LockAsync(Guid requestId, AbderaDbContext db) =>
        await db.GuardianLessonRequests
            .FromSqlInterpolated($"SELECT * FROM guardian_lesson_requests WHERE id = {requestId} FOR UPDATE")
            .SingleOrDefaultAsync()
            ?? throw new NotFoundException("Talep bulunamadı.");
}
