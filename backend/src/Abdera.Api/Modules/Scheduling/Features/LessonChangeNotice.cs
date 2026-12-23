using Abdera.Api.Modules.Messaging.Domain;
using Abdera.Api.Modules.Messaging.Features;
using Abdera.Api.Shared;
using Microsoft.EntityFrameworkCore;

namespace Abdera.Api.Modules.Scheduling.Features;

// Ders değişikliği bildirimleri - kullanıcı istekleri: "takvimde ders taşındığında ilgili
// öğretmenin ekranına bildirim gitsin" ve "ders telafi / saat değişimi / iptal durumlarında
// bildirim gelsin, mail gelsin". Alıcı: dersin öğretmeni + yöneticiler, işlemi yapan hariç
// (IStaffNotifier.NotifyLessonStaffAsync). E-posta kuyruğa alınır; çağıran handler
// SaveChanges'ten sonra IStaffNotifier.FlushEmailsAsync'i çağırır.
//
// Metinler tek yerde: ders birden fazla yoldan taşınabiliyor (sürükle-bırak onayı, ders
// detayından düzenleme) ve hepsinde aynı cümle görünmeli.
internal static class LessonChangeNotice
{
    // Tarih/saat okulun yerel saatinde ve tr-TR ile yazılır (CLAUDE.md: kullanıcıya görünen
    // metinde açık kültür; Dockerfile icu-data-full + DOTNET_SYSTEM_GLOBALIZATION_INVARIANT=false).
    public static async Task NotifyMovedAsync(
        IStaffNotifier notifier,
        AbderaDbContext db,
        IClock clock,
        Guid? actorUserId,
        Guid teacherId,
        Guid studentId,
        DateTimeOffset previousStartAt,
        DateTimeOffset newStartAt,
        Guid newLessonId,
        string? extraNote = null)
    {
        var body = $"{await StudentNameAsync(db, studentId)} · {Format(clock, previousStartAt)} → {Format(clock, newStartAt)}";
        if (!string.IsNullOrWhiteSpace(extraNote)) body += $" · {extraNote}";

        await notifier.NotifyLessonStaffAsync(
            teacherId, actorUserId, StaffNotificationType.LessonMoved, "Ders saati değişti", body, "lesson", newLessonId);
    }

    // Haftalık programın kendisi taşındı ("her Pazartesi 18:00 → her Cuma 18:15"). Referans
    // yeni seri: her taşıma yeni seri açtığı için ekran içi bildirimin idempotency anahtarı da odur.
    public static async Task NotifyScheduleChangedAsync(
        IStaffNotifier notifier,
        AbderaDbContext db,
        Guid? actorUserId,
        Guid teacherId,
        Guid studentId,
        DayOfWeek previousDay,
        TimeOnly previousTime,
        DayOfWeek newDay,
        TimeOnly newTime,
        Guid newSeriesId)
    {
        var body = $"{await StudentNameAsync(db, studentId)} · her {Weekly(previousDay, previousTime)} → her {Weekly(newDay, newTime)}";

        await notifier.NotifyLessonStaffAsync(
            teacherId, actorUserId, StaffNotificationType.LessonMoved, "Ders programı değişti", body, "lesson_series", newSeriesId);
    }

    public static async Task NotifyCancelledAsync(
        IStaffNotifier notifier,
        AbderaDbContext db,
        IClock clock,
        Guid? actorUserId,
        Guid teacherId,
        Guid studentId,
        DateTimeOffset startAt,
        Guid lessonId,
        bool makeupCreditEarned,
        string? reason)
    {
        var body = $"{await StudentNameAsync(db, studentId)} · {Format(clock, startAt)} · " +
                   (makeupCreditEarned ? "telafi hakkı tanındı" : "telafisiz");
        if (!string.IsNullOrWhiteSpace(reason)) body += $" · {reason.Trim()}";

        await notifier.NotifyLessonStaffAsync(
            teacherId, actorUserId, StaffNotificationType.LessonCancelled, "Ders iptal edildi", body, "lesson", lessonId,
            resurface: true);
    }

    // İptal edilen ders programa geri kondu (RestoreLesson, AZ). "Ders iptal edildi" bildirimini
    // almış öğretmen/yönetici dersin yapılacağını da aynı kanallardan öğrenmeli.
    public static async Task NotifyRestoredAsync(
        IStaffNotifier notifier,
        AbderaDbContext db,
        IClock clock,
        Guid? actorUserId,
        Guid teacherId,
        Guid studentId,
        DateTimeOffset cancelledStartAt,
        DateTimeOffset startAt,
        Guid lessonId,
        bool makeupCreditRevoked)
    {
        var body = $"{await StudentNameAsync(db, studentId)} · " +
                   (startAt == cancelledStartAt ? Format(clock, startAt) : $"{Format(clock, cancelledStartAt)} → {Format(clock, startAt)}") +
                   " · ders yapılacak";
        if (makeupCreditRevoked) body += " · telafi hakkı geri alındı";

        await notifier.NotifyLessonStaffAsync(
            teacherId, actorUserId, StaffNotificationType.LessonRestored, "Ders programa geri kondu", body, "lesson", lessonId,
            resurface: true);
    }

    // Grup dersinin o günkü oturumu toptan iptal edildi: öğrenci başına değil grup başına tek
    // bildirim. Referans iptal edilen ilk ders - aynı günü tekrar iptal etmek yeni bildirim açmaz.
    public static async Task NotifyGroupDayCancelledAsync(
        IStaffNotifier notifier,
        IClock clock,
        Guid? actorUserId,
        Guid teacherId,
        string groupName,
        DateTimeOffset startAt,
        int cancelledLessons,
        bool makeupCreditEarned,
        string? reason,
        Guid firstLessonId)
    {
        var body = $"{groupName} · {Format(clock, startAt)} · {cancelledLessons} öğrenci · " +
                   (makeupCreditEarned ? "telafi hakkı tanındı" : "telafisiz");
        if (!string.IsNullOrWhiteSpace(reason)) body += $" · {reason.Trim()}";

        await notifier.NotifyLessonStaffAsync(
            teacherId, actorUserId, StaffNotificationType.LessonCancelled, "Grup dersi iptal edildi", body, "lesson", firstLessonId,
            resurface: true);
    }

    public static async Task NotifyMakeupScheduledAsync(
        IStaffNotifier notifier,
        AbderaDbContext db,
        IClock clock,
        Guid? actorUserId,
        Guid teacherId,
        Guid studentId,
        DateTimeOffset startAt,
        Guid makeupLessonId)
    {
        var body = $"{await StudentNameAsync(db, studentId)} · {Format(clock, startAt)}";

        await notifier.NotifyLessonStaffAsync(
            teacherId, actorUserId, StaffNotificationType.MakeupScheduled, "Telafi dersi planlandı", body, "lesson", makeupLessonId);
    }

    // Planlanmış telafi dersi geri alındı (CancelLesson.UndoMakeupAsync): iptal bildirimi gibi
    // düşer ama "telafisiz" yazmaz - hak öğrenciye geri döndü, yeniden planlanabilir.
    public static async Task NotifyMakeupUndoneAsync(
        IStaffNotifier notifier,
        AbderaDbContext db,
        IClock clock,
        Guid? actorUserId,
        Guid teacherId,
        Guid studentId,
        DateTimeOffset startAt,
        Guid lessonId,
        bool makeupCreditReturned,
        string? reason)
    {
        var body = $"{await StudentNameAsync(db, studentId)} · {Format(clock, startAt)} · " +
                   (makeupCreditReturned ? "telafi hakkı öğrenciye geri döndü" : "telafi dersi kaldırıldı");
        if (!string.IsNullOrWhiteSpace(reason)) body += $" · {reason.Trim()}";

        await notifier.NotifyLessonStaffAsync(
            teacherId, actorUserId, StaffNotificationType.LessonCancelled, "Telafi dersi geri alındı", body, "lesson", lessonId);
    }

    // Öğrenci pasife alındı: öğretmen başına tek özet (docs/10-decisions.md AI). Referans,
    // kaldırılan ilk dersin id'si - yeni bir pasife alma yeni bir bildirim olsun diye.
    public static async Task NotifyStudentLessonsRemovedAsync(
        IStaffNotifier notifier,
        AbderaDbContext db,
        Guid? actorUserId,
        Guid teacherId,
        Guid studentId,
        int removedLessons,
        Guid firstRemovedLessonId)
    {
        var body = $"{await StudentNameAsync(db, studentId)} pasife alındı · {removedLessons} gelecek ders programdan kaldırıldı";

        await notifier.NotifyLessonStaffAsync(
            teacherId, actorUserId, StaffNotificationType.LessonCancelled, "Öğrencinin dersleri kaldırıldı", body,
            "student_deactivation", firstRemovedLessonId);
    }

    internal static async Task<string> StudentNameAsync(AbderaDbContext db, Guid studentId) =>
        await db.Students
            .Where(student => student.Id == studentId)
            .Select(student => student.FirstName + " " + student.LastName)
            .SingleOrDefaultAsync() ?? "Öğrenci";

    private static string Weekly(DayOfWeek day, TimeOnly time)
    {
        var culture = System.Globalization.CultureInfo.GetCultureInfo("tr-TR");
        return $"{culture.DateTimeFormat.GetDayName(day)} {time.ToString("HH:mm", culture)}";
    }

    internal static string Format(IClock clock, DateTimeOffset instant) =>
        clock.ToSchoolLocal(instant).ToString("d MMMM dddd HH:mm", System.Globalization.CultureInfo.GetCultureInfo("tr-TR"));
}
