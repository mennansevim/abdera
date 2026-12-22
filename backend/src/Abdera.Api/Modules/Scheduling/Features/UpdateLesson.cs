using System.Security.Claims;
using System.Text.Json;
using Abdera.Api.Modules.Auth.Domain;
using Abdera.Api.Modules.Billing.Domain;
using Abdera.Api.Modules.Billing.Features;
using Abdera.Api.Modules.Messaging.Domain;
using Abdera.Api.Modules.Messaging.Features;
using Abdera.Api.Modules.People;
using Abdera.Api.Modules.People.Domain;
using Abdera.Api.Modules.Scheduling.Domain;
using Abdera.Api.Shared;
using Microsoft.EntityFrameworkCore;

namespace Abdera.Api.Modules.Scheduling.Features;

public static class UpdateLesson
{
    public record Request(
        Guid StudentId,
        Guid TeacherId,
        DateTimeOffset StartAt,
        int DurationMinutes,
        LessonStatus Status);

    public record Response(Guid LessonId, Guid? ReplacedLessonId, LessonStatus Status);

    public static void MapUpdateLesson(this IEndpointRouteBuilder app)
    {
        app.MapPatch("/api/lessons/{lessonId:guid}", HandleAsync)
            .RequireAuthorization(AuthorizationPolicies.TeacherOrAdmin);
    }

    private static async Task<IResult> HandleAsync(
        Guid lessonId,
        Request request,
        ClaimsPrincipal principal,
        AbderaDbContext db,
        IClock clock,
        IConfiguration config,
        INotificationScheduler scheduler,
        IStaffNotifier staffNotifier)
    {
        // LOADTEST.md Round 1: N eş zamanlı PATCH isteği aynı dersi aynı anda okuyup hepsi
        // Status==Normal görebiliyordu (TOCTOU) - Lesson'da xmin/rowversion YOK (CLAUDE.md'nin
        // "eşzamanlı düzenleme riski olan tablolarda optimistic concurrency" kuralı burada
        // uygulanmamıştı), sonuç: aynı derse birden fazla "replacement" satırı üretiliyordu
        // (bkz. loadtest/verify-concurrent-reschedule.sh - 20 eş zamanlı istekten 4'ü 200 dönüp
        // 4 farklı replacement satırı yaratmıştı). Şema değişikliği (migration) gerektiren bir
        // xmin eklemek yerine - ki bu onay gerektirir - PESİMİST kilit yeterli: satırı
        // "FOR UPDATE" ile kilitleyip aynı transaction içinde SaveChanges'e kadar tutuyoruz.
        // İkinci istek bu satırda BLOKE olur, birincinin commit'inden sonra Status'u
        // "Rescheduled" görüp doğru şekilde 409 fırlatır - artık yalnızca TEK bir kazanan olur.
        await using var transaction = await db.Database.BeginTransactionAsync();

        var lesson = await db.Lessons
            .FromSqlInterpolated($"SELECT * FROM lessons WHERE id = {lessonId} FOR UPDATE")
            .SingleOrDefaultAsync()
            ?? throw new NotFoundException("Ders bulunamadı.");

        var teacherScope = await AuthContext.ResolveTeacherScopeAsync(principal, db);
        if (teacherScope is { } scopedTeacherId)
        {
            if (lesson.TeacherId != scopedTeacherId)
                throw new ForbiddenException("Bu ders size atanmamış.");
            if (request.TeacherId != lesson.TeacherId || request.StudentId != lesson.StudentId)
                throw new ForbiddenException("Öğretmen yalnızca kendi dersinin gün, saat, süre veya durumunu değiştirebilir.");
        }

        // Planlanmış telafi dersi de taşınabilir (#25); iptali bu formdan değil, öğrencisi de
        // değişmez - hak o öğrencinin. Taşınan ders yine telafi dersi olarak kalır.
        var isMakeup = lesson.Status == LessonStatus.Makeup;
        if (lesson.Status != LessonStatus.Normal && !isMakeup)
            throw new ConflictException($"'{lesson.Status}' durumundaki bir ders düzenlenemez.");
        if (isMakeup && request.Status == LessonStatus.Cancelled)
            throw new ConflictException("Telafi dersi bu formdan iptal edilmez; ders detayındaki \"Telafiyi geri al\" ile kaldırılır.");
        if (isMakeup && request.StudentId != lesson.StudentId)
            throw new ValidationFailedException(new Dictionary<string, string[]>
            {
                ["studentId"] = ["Telafi dersinin öğrencisi değiştirilemez; telafi hakkı bu öğrenciye ait."],
            });
        if (request.Status is not LessonStatus.Normal and not LessonStatus.Cancelled)
            throw new ValidationFailedException(new Dictionary<string, string[]>
            {
                ["status"] = ["Ders detayı üzerinden yalnızca planlı veya iptal durumu seçilebilir."],
            });
        if (request.DurationMinutes is < Lesson.MinimumDurationMinutes or > Lesson.MaximumDurationMinutes)
            throw new ValidationFailedException(new Dictionary<string, string[]>
            {
                ["durationMinutes"] = [$"Ders süresi {Lesson.MinimumDurationMinutes}–{Lesson.MaximumDurationMinutes} dakika arasında olmalı."],
            });
        // Admin geçmişe kalmış bir dersi de düzeltebilir: yanlış girilmiş bir ders saatini
        // sonradan düzeltmenin başka yolu yok ve kaydı silmek finansal/audit izini bozar
        // (kullanıcı kuralı: "admin takvimdeki dersleri iptal etme, telafi tanımlama,
        // güncelleme yetkisine sahiptir"). Öğretmen için kural sürüyor - geçmişi geriye
        // dönük değiştirmek ayrı bir yetkidir.
        if (request.StartAt <= clock.UtcNow && !AuthContext.IsAdmin(principal))
            throw new ValidationFailedException(new Dictionary<string, string[]>
            {
                ["startAt"] = ["Ders başlangıcı gelecekte olmalı."],
            });

        var actorId = AuthContext.GetUserId(principal);
        var before = JsonSerializer.Serialize(new
        {
            lesson.StudentId,
            lesson.TeacherId,
            lesson.StartAt,
            lesson.EndAt,
            Status = lesson.Status.ToString(),
        });

        if (request.Status == LessonStatus.Cancelled)
        {
            lesson.Cancel(clock.UtcNow);
            await scheduler.CancelPendingAsync("lesson", lesson.Id);

            // Revoked: ders bir kez iptal edilip programa geri konmuş (AZ); yeni iptal yeni hak doğurur.
            if (!await db.MakeupCredits.AnyAsync(credit => credit.SourceLessonId == lesson.Id && credit.Status != MakeupCreditStatus.Revoked))
            {
                var validDays = config.GetValue("Policy:MakeupCreditValidDays", 60);
                db.MakeupCredits.Add(MakeupCredit.Earn(
                    lesson.StudentId,
                    lesson.Id,
                    MakeupCreditEarnedReason.SchoolCancelled,
                    clock.UtcNow,
                    validDays));
            }

            db.AuditLogs.Add(AuditLog.Record(
                actorId,
                "lesson.cancelled_from_detail",
                nameof(Lesson),
                lesson.Id,
                clock.UtcNow,
                before,
                JsonSerializer.Serialize(new { Status = lesson.Status.ToString() })));
            await LessonChangeNotice.NotifyCancelledAsync(
                staffNotifier, db, clock, actorId, lesson.TeacherId, lesson.StudentId,
                lesson.StartAt, lesson.Id, makeupCreditEarned: true, reason: null);
            await db.SaveChangesAsync();
            await transaction.CommitAsync();
            await staffNotifier.FlushEmailsAsync();
            return Results.Ok(new Response(lesson.Id, null, lesson.Status));
        }

        var enrollmentExists = await db.Enrollments.AnyAsync(enrollment =>
            enrollment.StudentId == request.StudentId &&
            enrollment.TeacherId == request.TeacherId &&
            enrollment.InstrumentId == lesson.InstrumentId &&
            enrollment.Status == EnrollmentStatus.Active);
        if (!enrollmentExists)
            throw new ValidationFailedException(new Dictionary<string, string[]>
            {
                ["studentId"] = ["Seçilen öğrenci, öğretmen ve enstrüman için aktif bir kurs kaydı bulunamadı."],
            });

        var makeupCredit = isMakeup
            ? await db.MakeupCredits.SingleOrDefaultAsync(credit => credit.UsedLessonId == lesson.Id)
            : null;
        if (makeupCredit is not null)
        {
            var sourceLessonStartAt = await db.Lessons
                .Where(source => source.Id == makeupCredit.SourceLessonId)
                .Select(source => source.StartAt)
                .SingleAsync();
            MakeupCredits.EnsureWithinCreditWindow(makeupCredit, sourceLessonStartAt, request.StartAt, clock);
        }

        var endAt = request.StartAt.AddMinutes(request.DurationMinutes);
        var hasConflict = await LessonConflictChecker.HasOverlapAsync(
            db,
            request.TeacherId,
            request.StudentId,
            request.StartAt,
            endAt,
            lesson.Id);
        if (hasConflict)
            throw new ConflictException("Seçilen saat, öğretmenin veya öğrencinin başka bir dersiyle çakışıyor.");

        var replacement = Lesson.CreateEditedCopy(
            lesson,
            request.StudentId,
            request.TeacherId,
            request.StartAt,
            endAt,
            clock.UtcNow);
        db.Lessons.Add(replacement);
        makeupCredit?.MoveToLesson(replacement.Id);

        await scheduler.CancelPendingAsync("lesson", lesson.Id);
        var primaryGuardianId = await PrimaryGuardianResolver.ResolveAsync(db, replacement.StudentId);
        if (primaryGuardianId is { } guardianId)
        {
            var settings = await NotificationAutomationSettings.GetCurrentAsync(db);
            await scheduler.ScheduleAsync(
                NotificationJobType.LessonReminder,
                "lesson",
                replacement.Id,
                guardianId,
                replacement.StartAt.AddMinutes(-settings.LessonReminderMinutesBefore));
            await scheduler.ScheduleAsync(
                NotificationJobType.LessonRescheduled,
                "lesson",
                replacement.Id,
                guardianId,
                clock.UtcNow);
        }

        // Ders detayından yapılan düzenleme de bir "taşıma"dır: saat değiştiyse dersi
        // programında taşıyan öğretmen(ler) bunu ekranında görmeli. Öğretmen de değiştiyse
        // dersi kaybeden taraf sessiz kalmasın diye eski öğretmene de düşer.
        if (replacement.StartAt != lesson.StartAt)
        {
            await LessonChangeNotice.NotifyMovedAsync(
                staffNotifier, db, clock, actorId, replacement.TeacherId, replacement.StudentId,
                lesson.StartAt, replacement.StartAt, replacement.Id);

            if (replacement.TeacherId != lesson.TeacherId)
            {
                await LessonChangeNotice.NotifyMovedAsync(
                    staffNotifier, db, clock, actorId, lesson.TeacherId, replacement.StudentId,
                    lesson.StartAt, replacement.StartAt, replacement.Id,
                    extraNote: "ders başka bir öğretmene aktarıldı");
            }
        }

        db.AuditLogs.Add(AuditLog.Record(
            actorId,
            "lesson.updated",
            nameof(Lesson),
            replacement.Id,
            clock.UtcNow,
            before,
            JsonSerializer.Serialize(new
            {
                replacement.StudentId,
                replacement.TeacherId,
                replacement.StartAt,
                replacement.EndAt,
                Status = replacement.Status.ToString(),
                ReplacedLessonId = lesson.Id,
                MakeupCreditId = makeupCredit?.Id,
            })));

        await db.SaveChangesAsync();
        await transaction.CommitAsync();
        await staffNotifier.FlushEmailsAsync();
        return Results.Ok(new Response(replacement.Id, lesson.Id, replacement.Status));
    }
}
