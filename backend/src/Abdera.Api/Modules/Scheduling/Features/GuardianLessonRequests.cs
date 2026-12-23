using System.Security.Claims;
using System.Text.Json;
using Abdera.Api.Modules.Auth.Domain;
using Abdera.Api.Modules.Billing.Domain;
using Abdera.Api.Modules.Messaging.Domain;
using Abdera.Api.Modules.Messaging.Features;
using Abdera.Api.Modules.People.Features;
using Abdera.Api.Modules.Scheduling.Domain;
using Abdera.Api.Modules.Scheduling.Persistence;
using Abdera.Api.Shared;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace Abdera.Api.Modules.Scheduling.Features;

// Veli portalındaki ders iptali ve telafi talebi (docs/10-decisions.md BG4, BI). Talep takvimi
// değiştirmez; kararı yönetici verir (GuardianLessonRequestDecisions). Veli yalnızca kendi
// öğrencisinin dersi/hakkı için talep açar; öğretmen, kurs ve süre istemciden alınmaz.
public static class GuardianLessonRequests
{
    public const string ReferenceType = "guardian_lesson_request";

    // Sonuçlanan talep portalda bu kadar gün görünür - veli reddi ve gerekçesini kaçırmasın.
    private const int ResolvedVisibleDays = 30;

    public record CreateCancelRequest(string? Note);
    public record CreateMakeupRequest(DateTimeOffset StartAt, string? Note);

    public record SlotsResponse(
        string? TeacherName, string? InstrumentName, int DurationMinutes, bool SchoolPlans, IReadOnlyList<DateTimeOffset> Slots);

    // StartAt/EndAt: iptalde dersin, telafide istenen saatin kendisi.
    // EarnsMakeupCredit: yalnızca iptalde; onaylanırsa telafi hakkı doğar mı (24 saat kuralı, talep anına göre).
    public record RequestResponse(
        Guid Id, Guid StudentId, GuardianLessonRequestKind Kind, Guid? LessonId, Guid? MakeupCreditId,
        DateTimeOffset StartAt, DateTimeOffset EndAt, string TeacherName, string InstrumentName, bool? EarnsMakeupCredit,
        string? Note, GuardianLessonRequestStatus Status, string? DecisionNote, DateTimeOffset CreatedAt, DateTimeOffset? ResolvedAt);

    // NoticeHours: portal, talep göndermeden önce "telafi hakkı doğar mı"yı bu eşikle söyler.
    public record ListResponse(int NoticeHours, List<RequestResponse> Requests);

    public static void MapGuardianLessonRequests(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/guardian/me").RequireAuthorization(AuthorizationPolicies.GuardianOnly);
        group.MapGet("/lesson-requests", ListAsync);
        group.MapPost("/lessons/{lessonId:guid}/cancel-request", CreateCancelAsync);
        group.MapGet("/makeup-credits/{creditId:guid}/slots", SlotsAsync);
        group.MapPost("/makeup-credits/{creditId:guid}/request", CreateMakeupAsync);
        group.MapPost("/lesson-requests/{requestId:guid}/withdraw", WithdrawAsync);
    }

    private static async Task<IResult> ListAsync(ClaimsPrincipal principal, AbderaDbContext db, IClock clock, IConfiguration config)
    {
        // Öğrenciye göre listelenir: ikinci veli de diğerinin açtığı bekleyen talebi görür.
        var guardianId = AuthContext.GetUserId(principal);
        var since = clock.UtcNow.AddDays(-ResolvedVisibleDays);
        var requests = db.GuardianLessonRequests
            .Where(r => db.StudentGuardians.Any(sg => sg.GuardianId == guardianId && sg.StudentId == r.StudentId))
            .Where(r => r.Status == GuardianLessonRequestStatus.Pending || r.ResolvedAt >= since);
        return Results.Ok(new ListResponse(CancelLesson.NoticeHours(config), await ToResponsesAsync(requests, db, config)));
    }

    private static async Task<IResult> CreateCancelAsync(
        Guid lessonId, CreateCancelRequest request, ClaimsPrincipal principal, AbderaDbContext db, IClock clock,
        IConfiguration config, IStaffNotifier staffNotifier)
    {
        var guardianId = AuthContext.GetUserId(principal);
        await using var transaction = await db.Database.BeginTransactionAsync();
        var lesson = await db.Lessons
            .FromSqlInterpolated($"SELECT * FROM lessons WHERE id = {lessonId} FOR UPDATE")
            .SingleOrDefaultAsync()
            ?? throw new NotFoundException("Ders bulunamadı.");
        await GuardianPortal.EnsureOwnsStudentAsync(guardianId, lesson.StudentId, db);

        var lessonRequest = GuardianLessonRequest.ForCancel(guardianId, lesson, request.Note, clock.UtcNow);
        if (await db.GuardianLessonRequests.AnyAsync(r => r.LessonId == lessonId && r.Status == GuardianLessonRequestStatus.Pending))
            throw AlreadyPending();

        var earnsCredit = CancelLesson.IsNoticeEnough(lesson.StartAt, lessonRequest.CreatedAt, config);
        return await SaveNewAsync(lessonRequest, "Veli ders iptali istiyor",
            $"{await LessonChangeNotice.StudentNameAsync(db, lesson.StudentId)} · {LessonChangeNotice.Format(clock, lesson.StartAt)} · " +
            (earnsCredit ? "onaylanırsa telafi hakkı doğar" : "telafi hakkı doğmaz (24 saatten az kaldı)"),
            db, clock, config, staffNotifier, transaction);
    }

    private static async Task<IResult> SlotsAsync(
        Guid creditId, ClaimsPrincipal principal, AbderaDbContext db, IClock clock, IConfiguration config)
    {
        var credit = await db.MakeupCredits.AsNoTracking().SingleOrDefaultAsync(c => c.Id == creditId)
            ?? throw new NotFoundException("Telafi hakkı bulunamadı.");
        var (_, offer) = await LoadOfferAsync(credit, AuthContext.GetUserId(principal), db, clock, config);
        return Results.Ok(offer is null
            ? new SlotsResponse(null, null, 0, SchoolPlans: true, [])
            : new SlotsResponse(offer.TeacherName, offer.InstrumentName, offer.DurationMinutes, offer.SchoolPlans, offer.Slots));
    }

    private static async Task<IResult> CreateMakeupAsync(
        Guid creditId, CreateMakeupRequest request, ClaimsPrincipal principal, AbderaDbContext db, IClock clock,
        IConfiguration config, IStaffNotifier staffNotifier)
    {
        var guardianId = AuthContext.GetUserId(principal);
        await using var transaction = await db.Database.BeginTransactionAsync();
        var credit = await db.MakeupCredits
            .FromSqlInterpolated($"SELECT * FROM makeup_credits WHERE id = {creditId} FOR UPDATE")
            .SingleOrDefaultAsync()
            ?? throw new NotFoundException("Telafi hakkı bulunamadı.");
        var (studentId, offer) = await LoadOfferAsync(credit, guardianId, db, clock, config);

        if (await db.GuardianLessonRequests.AnyAsync(r => r.MakeupCreditId == creditId && r.Status == GuardianLessonRequestStatus.Pending))
            throw AlreadyPending();
        if (offer is null || offer.SchoolPlans)
            throw new ConflictException("Bu telafi dersinin saatini okul planlıyor. Okula mesaj yazabilirsiniz.");
        var startAt = request.StartAt.ToUniversalTime();
        if (!offer.Slots.Contains(startAt))
            throw new ConflictException("Bu saat artık uygun değil. Lütfen başka bir saat seçin.");

        var lessonRequest = GuardianLessonRequest.ForMakeup(
            guardianId, studentId, creditId, offer.TeacherId, offer.InstrumentId,
            startAt, startAt.AddMinutes(offer.DurationMinutes), request.Note, clock.UtcNow);
        return await SaveNewAsync(lessonRequest, "Veli telafi saati istiyor",
            $"{await LessonChangeNotice.StudentNameAsync(db, studentId)} · {LessonChangeNotice.Format(clock, startAt)} · {offer.TeacherName}",
            db, clock, config, staffNotifier, transaction);
    }

    private static async Task<IResult> WithdrawAsync(
        Guid requestId, ClaimsPrincipal principal, AbderaDbContext db, IClock clock, IConfiguration config)
    {
        await using var transaction = await db.Database.BeginTransactionAsync();
        var request = await db.GuardianLessonRequests
            .FromSqlInterpolated($"SELECT * FROM guardian_lesson_requests WHERE id = {requestId} FOR UPDATE")
            .SingleOrDefaultAsync()
            ?? throw new NotFoundException("Talep bulunamadı.");
        var guardianId = AuthContext.GetUserId(principal);
        await GuardianPortal.EnsureOwnsStudentAsync(guardianId, request.StudentId, db);

        var now = clock.UtcNow;
        request.Withdraw(now);
        await GuardianLessonRequestCloser.ClearNotificationsAsync(db, request.Id, now);
        db.AuditLogs.Add(AuditLog.Record(
            null, "guardian_lesson_request.withdrawn", nameof(GuardianLessonRequest), request.Id, now,
            afterJson: JsonSerializer.Serialize(new { GuardianId = guardianId, request.StudentId, request.LessonId, request.MakeupCreditId })));
        await db.SaveChangesAsync();
        await transaction.CommitAsync();
        return Results.Ok((await ToResponsesAsync(db.GuardianLessonRequests.Where(r => r.Id == requestId), db, config)).Single());
    }

    private static async Task<(Guid StudentId, GuardianMakeupSlots.Offer? Offer)> LoadOfferAsync(
        MakeupCredit credit, Guid guardianId, AbderaDbContext db, IClock clock, IConfiguration config)
    {
        await GuardianPortal.EnsureOwnsStudentAsync(guardianId, credit.StudentId, db);
        if (credit.Status != MakeupCreditStatus.Available || credit.ExpiresAt <= clock.UtcNow)
            throw new ConflictException("Bu telafi hakkı kullanılmış ya da süresi dolmuş.");

        var sourceLesson = await db.Lessons.AsNoTracking().SingleOrDefaultAsync(l => l.Id == credit.SourceLessonId)
            ?? throw new NotFoundException("Telafi hakkının dersi bulunamadı.");
        return (credit.StudentId, await GuardianMakeupSlots.FindAsync(db, clock, config, credit, sourceLesson));
    }

    private static async Task<IResult> SaveNewAsync(
        GuardianLessonRequest request, string title, string body, AbderaDbContext db, IClock clock, IConfiguration config,
        IStaffNotifier staffNotifier, Microsoft.EntityFrameworkCore.Storage.IDbContextTransaction transaction)
    {
        db.GuardianLessonRequests.Add(request);
        await staffNotifier.NotifyAdminsAsync(
            StaffNotificationType.GuardianLessonRequest, title,
            request.Note is null ? body : $"{body} · {request.Note}", ReferenceType, request.Id);
        // Velinin users satırı yok: aktör null kalır, kim olduğu gövdede yazar (GuardianAuth ile aynı desen).
        db.AuditLogs.Add(AuditLog.Record(
            null, "guardian_lesson_request.created", nameof(GuardianLessonRequest), request.Id, clock.UtcNow,
            afterJson: JsonSerializer.Serialize(new
            {
                request.GuardianId, request.StudentId, Kind = request.Kind.ToString(), request.LessonId,
                request.MakeupCreditId, request.TeacherId, request.ProposedStartAt, request.Note,
            })));
        try
        {
            await db.SaveChangesAsync();
        }
        catch (DbUpdateException ex) when (ex.InnerException is PostgresException
        {
            SqlState: PostgresErrorCodes.UniqueViolation,
            ConstraintName: GuardianLessonRequestConfiguration.OnePendingPerLesson or GuardianLessonRequestConfiguration.OnePendingPerCredit,
        })
        {
            throw AlreadyPending();
        }
        await transaction.CommitAsync();
        await staffNotifier.FlushEmailsAsync();
        return Results.Created($"/api/guardian/me/lesson-requests/{request.Id}",
            (await ToResponsesAsync(db.GuardianLessonRequests.Where(r => r.Id == request.Id), db, config)).Single());
    }

    private static ConflictException AlreadyPending() =>
        new("Bunun için zaten okulun yanıtını bekleyen bir talep var.");

    private static async Task<List<RequestResponse>> ToResponsesAsync(
        IQueryable<GuardianLessonRequest> requests, AbderaDbContext db, IConfiguration config)
    {
        var rows = await GuardianLessonRequestRows.LoadAsync(requests, db);
        return rows.OrderByDescending(row => row.Request.CreatedAt).Select(row => new RequestResponse(
            row.Request.Id, row.Request.StudentId, row.Request.Kind, row.Request.LessonId, row.Request.MakeupCreditId,
            row.StartAt, row.EndAt, row.TeacherName, row.InstrumentName, row.EarnsMakeupCredit(config),
            row.Request.Note, row.Request.Status, row.Request.DecisionNote, row.Request.CreatedAt, row.Request.ResolvedAt)).ToList();
    }
}

// Talep satırının okunur hâli: portal ve yönetici listesi aynı sorguyu kullanır.
internal record GuardianLessonRequestRow(
    GuardianLessonRequest Request, DateTimeOffset StartAt, DateTimeOffset EndAt, Guid TeacherId,
    LessonStatus? LessonStatus, string TeacherName, string InstrumentName)
{
    public bool? EarnsMakeupCredit(IConfiguration config) => Request.Kind == GuardianLessonRequestKind.Cancel
        ? CancelLesson.IsNoticeEnough(StartAt, Request.CreatedAt, config)
        : null;
}

internal static class GuardianLessonRequestRows
{
    public static async Task<List<GuardianLessonRequestRow>> LoadAsync(IQueryable<GuardianLessonRequest> requests, AbderaDbContext db)
    {
        var rows = await (
            from request in requests.AsNoTracking()
            join lesson in db.Lessons on request.LessonId equals (Guid?)lesson.Id into lessons
            from lesson in lessons.DefaultIfEmpty()
            let teacherId = lesson != null ? lesson.TeacherId : request.TeacherId
            let instrumentId = lesson != null ? lesson.InstrumentId : request.InstrumentId
            join teacher in db.Teachers on teacherId equals teacher.Id
            join instrument in db.Instruments on instrumentId equals instrument.Id
            select new
            {
                Request = request,
                Lesson = lesson,
                TeacherId = teacher.Id,
                TeacherName = teacher.FirstName + " " + teacher.LastName,
                InstrumentName = instrument.Name,
            }).ToListAsync();

        return rows.Select(row => new GuardianLessonRequestRow(
            row.Request,
            row.Lesson?.StartAt ?? row.Request.ProposedStartAt!.Value,
            row.Lesson?.EndAt ?? row.Request.ProposedEndAt!.Value,
            row.TeacherId, row.Lesson?.Status, row.TeacherName, row.InstrumentName)).ToList();
    }
}
