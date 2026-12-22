using System.Security.Claims;
using System.Text.Json;
using Abdera.Api.Modules.Auth.Domain;
using Abdera.Api.Modules.Billing.Domain;
using Abdera.Api.Modules.Messaging.Domain;
using Abdera.Api.Modules.Messaging.Features;
using Abdera.Api.Modules.People;
using Abdera.Api.Modules.People.Domain;
using Abdera.Api.Modules.Scheduling.Domain;
using Abdera.Api.Shared;
using Microsoft.EntityFrameworkCore;

namespace Abdera.Api.Modules.Scheduling.Features;

// docs/10-decisions.md AZ: iptal edilen ders programa geri konur. Saha bildirimi: veli sabah
// iptal etti, öğretmen "İptal et + telafi" dedi, sonra veli "yetişiyoruz" diye aradı; dersi geri
// koymanın yolu yoktu, telafi de en erken ertesi güne yazılabiliyordu.
//
// İptalin tersidir: ders yeniden planlı olur, iptalin doğurduğu kullanılmamış telafi hakkı geri
// alınır, veli hatırlatması yeniden kurulur. Öğrenci aynı gün başka saatte gelecekse StartAt
// verilir; başka güne ders yazmak telafinin işidir.
public static class RestoreLesson
{
    // StartAt boşsa ders kendi saatine döner.
    public record Request(DateTimeOffset? StartAt = null);

    // LessonId: programda yaşayan ders. Saat değiştiyse yeni satırdır (eski satır Rescheduled donar).
    public record Response(Guid LessonId, DateTimeOffset StartAt, bool MakeupCreditRevoked);

    public static void MapRestoreLesson(this IEndpointRouteBuilder app)
    {
        app.MapPost("/api/lessons/{lessonId:guid}/restore", HandleAsync)
            .RequireAuthorization(AuthorizationPolicies.TeacherOrAdmin);
    }

    private static async Task<IResult> HandleAsync(
        Guid lessonId, Request request, ClaimsPrincipal principal, AbderaDbContext db, IClock clock,
        INotificationScheduler scheduler, IStaffNotifier staffNotifier)
    {
        // CancelLesson ile aynı kilit (AW8): önce ders satırı, sonra telafi hakkı.
        await using var transaction = await db.Database.BeginTransactionAsync();
        var lesson = await db.Lessons
            .FromSqlInterpolated($"SELECT * FROM lessons WHERE id = {lessonId} FOR UPDATE")
            .SingleOrDefaultAsync()
            ?? throw new NotFoundException("Ders bulunamadı.");

        var teacherScope = await AuthContext.ResolveTeacherScopeAsync(principal, db);
        if (teacherScope is { } scopedTeacherId && scopedTeacherId != lesson.TeacherId)
            throw new ForbiddenException("Bu ders size atanmamış.");

        var now = clock.UtcNow;
        var previousStartAt = lesson.StartAt;
        var startAt = request.StartAt?.ToUniversalTime() ?? previousStartAt;
        var lessonDay = LocalDay(previousStartAt, clock);

        // Öğretmen bugünün dersini saati geçmiş olsa da geri koyar (öğrenci geç kaldı, ders yapıldı);
        // daha eski günleri düzeltmek UpdateLesson'daki gibi yöneticinin yetkisidir.
        if (teacherScope is not null && lessonDay < LocalDay(now, clock))
            throw new ForbiddenException("Geçmiş bir günün dersini yalnızca yönetici programa geri koyabilir.");
        if (LocalDay(startAt, clock) != lessonDay)
            throw new ValidationFailedException(new Dictionary<string, string[]>
            {
                ["startAt"] = ["Ders yalnızca kendi gününe geri konabilir. Başka bir gün için telafi planlayın."],
            });

        lesson.Restore(now);

        // Kaldırılmış telafi dersinin hakkı öğrenciye zaten döndü; ders olarak geri konsaydı hak
        // harcanmadan ikinci bir ders doğardı.
        if (await WasMakeupAsync(lesson, db))
            throw new ConflictException("Bu bir telafi dersiydi ve telafi hakkı öğrenciye geri döndü. \"Telafi planla\" ile yeniden yerleştirin.");

        var isStudying = await db.Enrollments.AnyAsync(enrollment =>
            enrollment.StudentId == lesson.StudentId &&
            enrollment.TeacherId == lesson.TeacherId &&
            enrollment.InstrumentId == lesson.InstrumentId &&
            enrollment.Status == EnrollmentStatus.Active) &&
            await db.Students.AnyAsync(student => student.Id == lesson.StudentId && student.Status == StudentStatus.Active);
        if (!isStudying)
            throw new ConflictException("Öğrencinin bu öğretmenle aktif bir kurs kaydı yok; ders programa geri konamaz.");

        var endAt = startAt + (lesson.EndAt - lesson.StartAt);
        // Grup dersinde aynı sınıfın diğer üyeleri öğretmenin o saatini zaten tutar - çakışma değildir.
        var lessonGroupId = await db.LessonSeries
            .Where(series => series.Id == lesson.LessonSeriesId)
            .Select(series => series.LessonGroupId)
            .SingleOrDefaultAsync();
        if (await LessonConflictChecker.HasOverlapAsync(
                db, lesson.TeacherId, lesson.StudentId, startAt, endAt, lesson.Id, lessonGroupId: lessonGroupId))
            throw new ConflictException("Bu saat dolu: öğretmenin veya öğrencinin başka bir dersi var. Aynı gün içinde başka bir saat seçin.");

        var creditRevoked = await RevokeCreditAsync(lesson.Id, db, clock);

        var active = lesson;
        if (startAt != previousStartAt)
        {
            active = Lesson.CreateEditedCopy(lesson, lesson.StudentId, lesson.TeacherId, startAt, endAt, now);
            db.Lessons.Add(active);
        }

        var actorId = AuthContext.GetUserId(principal);
        await ScheduleGuardianMessagesAsync(active, moved: active.Id != lesson.Id, db, scheduler, now);
        await LessonChangeNotice.NotifyRestoredAsync(
            staffNotifier, db, clock, actorId, active.TeacherId, active.StudentId,
            previousStartAt, active.StartAt, active.Id, creditRevoked);

        db.AuditLogs.Add(AuditLog.Record(
            actorId,
            "lesson.restored",
            nameof(Lesson),
            active.Id,
            now,
            JsonSerializer.Serialize(new { Status = LessonStatus.Cancelled.ToString(), StartAt = previousStartAt }),
            JsonSerializer.Serialize(new
            {
                Status = active.Status.ToString(),
                active.StartAt,
                active.EndAt,
                ReplacedLessonId = active.Id == lesson.Id ? (Guid?)null : lesson.Id,
                MakeupCreditRevoked = creditRevoked,
            })));

        await db.SaveChangesAsync();
        await transaction.CommitAsync();
        await staffNotifier.FlushEmailsAsync();
        return Results.Ok(new Response(active.Id, active.StartAt, creditRevoked));
    }

    // Ders yapılacağına göre iptalden doğan hak kalmamalı. Hak bir telafi dersine harcandıysa önce
    // o ders kaldırılır - aksi halde öğrenci tek aidatla hem dersi hem telafisini alırdı.
    private static async Task<bool> RevokeCreditAsync(Guid lessonId, AbderaDbContext db, IClock clock)
    {
        var credits = await db.MakeupCredits
            .FromSqlInterpolated($"SELECT * FROM makeup_credits WHERE source_lesson_id = {lessonId} FOR UPDATE")
            .ToListAsync();

        if (credits.FirstOrDefault(credit => credit.Status == MakeupCreditStatus.Used) is { } used)
        {
            var makeup = await db.Lessons.AsNoTracking().SingleOrDefaultAsync(item => item.Id == used.UsedLessonId);
            var when = makeup is null
                ? ""
                : clock.ToSchoolLocal(makeup.StartAt).ToString("d MMMM HH:mm", System.Globalization.CultureInfo.GetCultureInfo("tr-TR")) + " ";
            throw new ConflictException(makeup?.Status == LessonStatus.Completed
                ? $"Bu dersin telafisi ({when.Trim()}) yapılmış; ders programa geri konamaz."
                : $"Bu dersin yerine {when}telafi dersi planlanmış. Önce takvimde o derse dokunup \"Telafiyi geri al\" deyin.");
        }

        // Revoke yalnızca kullanılabilir hakkı geri alır; süresi dolmuş hak olduğu gibi kalır.
        return credits.Count(credit => credit.Revoke()) > 0;
    }

    // İptalde hatırlatma job'ı Cancelled'a düştü; UNIQUE anahtar yenisine izin vermediği için aynı
    // satır yeniden kuyruğa alınır. Geç kalmış mesaj kurulmaz.
    private static async Task ScheduleGuardianMessagesAsync(
        Lesson lesson, bool moved, AbderaDbContext db, INotificationScheduler scheduler, DateTimeOffset now)
    {
        if (lesson.StartAt <= now) return;
        if (await PrimaryGuardianResolver.ResolveAsync(db, lesson.StudentId) is not { } guardianId) return;

        var settings = await NotificationAutomationSettings.GetCurrentAsync(db);
        var remindAt = lesson.StartAt.AddMinutes(-settings.LessonReminderMinutesBefore);
        if (settings.IsEnabled && remindAt > now)
            await scheduler.ScheduleRepeatableAsync(NotificationJobType.LessonReminder, "lesson", lesson.Id, guardianId, remindAt);
        if (moved)
            await scheduler.ScheduleAsync(NotificationJobType.LessonRescheduled, "lesson", lesson.Id, guardianId, now);
    }

    // Telafi dersi hiçbir zaman seriye bağlı değildir; taşınmışsa zincirindeki hiçbir satır da
    // değildir. Normal ders ya kendisi ya da taşındığı ilk satır bir seriden gelir.
    private static async Task<bool> WasMakeupAsync(Lesson lesson, AbderaDbContext db)
    {
        var (seriesId, originalId) = (lesson.LessonSeriesId, lesson.OriginalLessonId);
        while (seriesId is null && originalId is { } id)
        {
            var original = await db.Lessons
                .Where(item => item.Id == id)
                .Select(item => new { item.LessonSeriesId, item.OriginalLessonId })
                .SingleOrDefaultAsync();
            (seriesId, originalId) = (original?.LessonSeriesId, original?.OriginalLessonId);
        }

        return seriesId is null;
    }

    private static DateOnly LocalDay(DateTimeOffset instant, IClock clock) =>
        DateOnly.FromDateTime(clock.ToSchoolLocal(instant).Date);
}
