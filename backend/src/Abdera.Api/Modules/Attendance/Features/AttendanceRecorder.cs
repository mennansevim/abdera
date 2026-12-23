using Abdera.Api.Modules.Attendance.Domain;
using Abdera.Api.Modules.Attendance.Infrastructure;
using Abdera.Api.Modules.Auth.Domain;
using Abdera.Api.Modules.Billing.Infrastructure;
using Abdera.Api.Modules.Messaging.Domain;
using Abdera.Api.Modules.Billing.Features;
using Abdera.Api.Modules.Messaging.Features;
using Abdera.Api.Modules.Scheduling.Domain;
using Abdera.Api.Modules.Scheduling.Features;
using Abdera.Api.Modules.Scheduling.Infrastructure;
using Abdera.Api.Shared;
using Microsoft.EntityFrameworkCore;

namespace Abdera.Api.Modules.Attendance.Features;

// Yoklama yazmanın ortak yolu: uygulamadaki Geldi/Gelmedi (MarkAttendance) ve personelin
// WhatsApp butonu (docs/10-decisions.md AN) aynı adımları aynı sırayla atar - zildeki soru
// kapanır, ders tamamlanır, Mazeretli telafi hakkı izlenir, kaydedilir ve SONRA dönem kartı
// tahakkuku çalışır (CLAUDE.md: yoklama yazan her yol SyncForLessonAsync çağırır).
//
// SaveChanges ÇAĞIRIR: tahakkuk kaydedilmiş yoklamayı okur. Çağıranın aynı DbContext'te
// bekleyen değişiklikleri de bu kayda girer.
internal static class AttendanceRecorder
{
    public record Outcome(LessonAttendance Attendance, bool Created);

    public static async Task<Outcome> RecordAsync(
        AbderaDbContext db, IClock clock, IConfiguration config, IStaffNotifier notifier, Lesson lesson,
        AttendanceStatus status, string? note, Guid? actorUserId, string? createdAuditAction)
    {
        // Aynı derse aynı anda gelen iki yoklama (çift dokunuş, zil + takvim, WhatsApp butonu) sırayla
        // işlenir: ikincisi birincinin kaydını görüp düzeltme olur.
        await using var transaction = await LessonRowLock.AcquireAsync(db, lesson);

        var outcome = await RecordLockedAsync(db, clock, config, notifier, lesson, status, note, actorUserId, createdAuditAction);
        if (transaction is not null) await transaction.CommitAsync();
        return outcome;
    }

    private static async Task<Outcome> RecordLockedAsync(
        AbderaDbContext db, IClock clock, IConfiguration config, IStaffNotifier notifier, Lesson lesson,
        AttendanceStatus status, string? note, Guid? actorUserId, string? createdAuditAction)
    {
        var existing = await db.LessonAttendances.SingleOrDefaultAsync(a => a.LessonId == lesson.Id);

        // Zildeki "öğrenci geldi mi?" sorusu cevaplandı - kim girerse girsin (öğretmen zilden,
        // yönetici takvimden, WhatsApp butonundan) soru herkeste aynı kayıtla birlikte kapanır.
        await notifier.ClearReminderForAllAsync(
            StaffNotificationType.AttendanceMissing, AttendanceReminderJob.ReferenceType, lesson.Id);

        if (existing is null)
        {
            // İlk kayıt her zaman dersin öğretmenine ait olarak işlenir - Admin override bile
            // etse "kim işledi" alanı ders sahibini gösterir; audit'te gerçek aktör görünür.
            var attendance = LessonAttendance.Create(lesson.Id, status, lesson.TeacherId, note, clock.UtcNow);
            db.LessonAttendances.Add(attendance);
            lesson.Complete(clock.UtcNow);
            await GuardianLessonRequestCloser.CloseForLessonsAsync(db, [lesson.Id], clock.UtcNow);

            if (createdAuditAction is not null)
                db.AuditLogs.Add(AuditLog.Record(actorUserId, createdAuditAction, nameof(LessonAttendance), attendance.Id, clock.UtcNow));

            // Mazeretli ders telafi hakkı doğurur (docs/10-decisions.md A2 altındaki satır); dönem
            // kartında satır doldurmaz, telafi dersi Geldi olunca o doldurur (AD13).
            if (status == AttendanceStatus.Excused)
                await ExcusedMakeupCredit.SyncAsync(db, lesson, isExcused: true, clock, config, actorUserId);

            await db.SaveChangesAsync();
            await CycleReceivableAccruer.SyncForLessonAsync(db, clock, lesson, actorUserId);
            return new Outcome(attendance, Created: true);
        }

        // JsonSerializer kullanılır - elle string birleştirme hem kültüre hem kaçış (escaping)
        // karakterlerine karşı kırılgan (bkz. CLAUDE.md - BulkUpdate.cs'deki benzer düzeltme notu).
        var before = System.Text.Json.JsonSerializer.Serialize(new { status = existing.Status.ToString(), note = existing.Note });
        var wasExcused = existing.Status == AttendanceStatus.Excused;
        existing.Correct(status, lesson.TeacherId, note, clock.UtcNow);
        db.AuditLogs.Add(AuditLog.Record(actorUserId, "lesson.attendance_corrected", nameof(LessonAttendance), existing.Id, clock.UtcNow, beforeJson: before,
            afterJson: System.Text.Json.JsonSerializer.Serialize(new { status = existing.Status.ToString(), note = existing.Note })));

        // Düzeltme Mazeretli'ye giriyor ya da ondan çıkıyorsa telafi hakkı da izler.
        var isExcused = status == AttendanceStatus.Excused;
        if (wasExcused != isExcused)
            await ExcusedMakeupCredit.SyncAsync(db, lesson, isExcused, clock, config, actorUserId);

        await db.SaveChangesAsync();
        // Düzeltme kartın satırlarını kaydırabilir (Geldi -> Gelmedi bir dönemi geri alır).
        await CycleReceivableAccruer.SyncForLessonAsync(db, clock, lesson, actorUserId);
        return new Outcome(existing, Created: false);
    }
}
