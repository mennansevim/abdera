using Abdera.Api.Modules.Messaging.Domain;
using Abdera.Api.Modules.People;
using Abdera.Api.Modules.People.Domain;
using Abdera.Api.Modules.Scheduling.Domain;
using Abdera.Api.Shared;
using Microsoft.EntityFrameworkCore;

namespace Abdera.Api.Modules.Messaging.Features;

// docs/06-whatsapp.md: "Scheduling/Billing doğrudan Meta API çağırmaz - INotificationScheduler
// benzeri bir port üzerinden NotificationJob oluşturur." Bu, diğer modüllerin Messaging'e
// bağımlı olduğu TEK nokta - port burada, kullanımı Scheduling/Billing'in kendi handler'larında.
public enum ReminderScheduleOutcome
{
    Scheduled,
    AlreadyQueued,
    NoGuardian,
    NoConsent,
}

public interface INotificationScheduler
{
    /// <returns>Job gerçekten oluşturulduysa true; rıza kapalıysa veya zaten varsa false.</returns>
    Task<bool> ScheduleAsync(
        NotificationJobType type, string referenceType, Guid referenceId, Guid guardianId, DateTimeOffset scheduledAt);

    /// <summary>
    /// Elle tekrarlanabilen hatırlatma: job gönderilmiş, başarısız ya da iptal edilmişse aynı satır
    /// yeniden kuyruğa alınır. Yalnızca gönderim sırasındaki job tekrarlanmaz.
    /// </summary>
    Task<ReminderScheduleOutcome> ScheduleRepeatableAsync(
        NotificationJobType type, string referenceType, Guid referenceId, Guid guardianId, DateTimeOffset scheduledAt);

    /// <summary>
    /// Öğretmene giden job (docs/10-decisions.md AK). Öğretmenin numarası yoksa veya öğretmen
    /// pasifse açılmaz. Aynı referansın job'ı gönderilmiş/iptal edilmişse yeniden kuyruğa alınır;
    /// henüz bekliyorsa dokunulmaz - mesaj gönderim anındaki durumu yazar.
    /// </summary>
    /// <returns>Job kuyrukta (yeni ya da zaten bekleyen) ise true.</returns>
    Task<bool> ScheduleForTeacherAsync(
        NotificationJobType type, string referenceType, Guid referenceId, Guid teacherId, DateTimeOffset scheduledAt);

    /// <summary>docs/10-decisions.md A4: ders değişince/iptal olunca bekleyen job iptal edilir.</summary>
    Task CancelPendingAsync(string referenceType, Guid referenceId);

    /// <summary>A8: velinin bildirim onayı kapanınca ona giden bekleyen tüm job'lar iptal edilir.</summary>
    Task CancelPendingForRecipientAsync(string phoneNumber);

    /// <summary>
    /// BH1: velinin numarası değişince ona giden bekleyen job'lar yeni numaraya geçer. Personel
    /// job'larına dokunulmaz - aynı numara bir öğretmenin de olabilir.
    /// </summary>
    Task MovePendingToNewNumberAsync(string previousPhoneNumber, string newPhoneNumber);

    /// <summary>
    /// Bir dersin veli hatırlatmalarını (ders günü + dersten önce) ayara göre kurar - zamanın tek
    /// hesabı LessonReminderPlan'dır (BA). Ders kuran ya da taşıyan her yol bunu çağırır.
    /// </summary>
    /// <param name="restored">
    /// Ders programa geri kondu: iptal edilmiş/gönderilmiş satır yeniden kuyruğa alınır ve vakti
    /// geçmiş hatırlatma kurulmaz.
    /// </param>
    Task ScheduleLessonRemindersAsync(Guid lessonId, DateTimeOffset startAt, Guid guardianId, bool restored = false);

    /// <summary>
    /// Velinin bildirim onayı açılınca, birincil velisi olduğu öğrencilerin gelecekteki dersleri
    /// için ders hatırlatmalarını kurar (onay kapalıyken hiç kurulmamış ya da iptal edilmişlerdi).
    /// </summary>
    Task ScheduleUpcomingLessonRemindersAsync(Guid guardianId);

    /// <summary>
    /// Hatırlatma ayarı değişince gelecekteki tüm derslerin hatırlatmalarını yeni ayara eşitler:
    /// eksik olan kurulur, saati değişen ötelenir, artık istenmeyen iptal edilir. Dersler aylar
    /// öncesinden üretildiği için bu olmadan yeni ayar yalnızca sonradan açılan derslerde çalışırdı.
    /// </summary>
    Task SyncLessonRemindersAsync(NotificationAutomationSettings settings);
}

public class NotificationScheduler(AbderaDbContext db, IClock clock) : INotificationScheduler
{
    public async Task<bool> ScheduleAsync(
        NotificationJobType type, string referenceType, Guid referenceId, Guid guardianId, DateTimeOffset scheduledAt)
    {
        var guardian = await db.Guardians.SingleOrDefaultAsync(g => g.Id == guardianId);
        // docs/06-whatsapp.md A8: rızası kapalı veliye asla job açılmaz.
        if (guardian is null || !guardian.NotificationConsent) return false;

        // Faz 3: ders hatırlatması otomasyonu admin panelden kapatılabilir - kapalıyken
        // yeni ders hatırlatması job'ı açılmaz (mevcut bekleyen job'lar ayrıca ayar değişince
        // Features/AutomationSettings.cs tarafından iptal edilir).
        if (LessonReminderPlan.IsLessonReminder(type))
        {
            var settings = await NotificationAutomationSettings.GetCurrentAsync(db);
            if (!settings.IsEnabled) return false;
        }

        // A5 idempotency: aynı referans için zaten bekleyen/gönderilmiş bir job varsa tekrar açma.
        // (İptal edilmiş bir job'ın yerine yenisi açılabilmeli - A4'ün "yenisi kurulur" kuralı.)
        var alreadyExists = await db.NotificationJobs.AnyAsync(j =>
            j.Type == type && j.ReferenceType == referenceType && j.ReferenceId == referenceId &&
            j.Status != NotificationJobStatus.Cancelled);
        if (alreadyExists) return false;

        // Not: sessiz saat (A6) burada DEĞİL, NotificationDispatcher'da (worker) kontrol edilir -
        // docs/06-whatsapp.md: "worker tarafından gönderilmeden önce kontrol edilir." Burada
        // öteleseydik, worker uzun süre çalışmayıp scheduled_at'ten çok sonra devreye girdiğinde
        // job'ın YENİDEN sessiz saate düşüp düşmediğini asla tekrar kontrol edemezdik.
        db.NotificationJobs.Add(NotificationJob.Create(type, guardian.PhoneNumber, referenceType, referenceId, scheduledAt, clock.UtcNow));
        return true;
    }

    public async Task<ReminderScheduleOutcome> ScheduleRepeatableAsync(
        NotificationJobType type, string referenceType, Guid referenceId, Guid guardianId, DateTimeOffset scheduledAt)
    {
        var guardian = await db.Guardians.SingleOrDefaultAsync(g => g.Id == guardianId);
        if (guardian is null) return ReminderScheduleOutcome.NoGuardian;
        if (!guardian.NotificationConsent) return ReminderScheduleOutcome.NoConsent;

        var now = clock.UtcNow;
        var job = await db.NotificationJobs.SingleOrDefaultAsync(j =>
            j.Type == type && j.ReferenceType == referenceType && j.ReferenceId == referenceId);
        if (job is null)
        {
            db.NotificationJobs.Add(NotificationJob.Create(type, guardian.PhoneNumber, referenceType, referenceId, scheduledAt, now));
            return ReminderScheduleOutcome.Scheduled;
        }

        if (job.Status is NotificationJobStatus.Pending or NotificationJobStatus.Processing)
            return ReminderScheduleOutcome.AlreadyQueued;

        job.Requeue(guardian.PhoneNumber, scheduledAt, now);
        return ReminderScheduleOutcome.Scheduled;
    }

    public async Task<bool> ScheduleForTeacherAsync(
        NotificationJobType type, string referenceType, Guid referenceId, Guid teacherId, DateTimeOffset scheduledAt)
    {
        var teacher = await db.Teachers.SingleOrDefaultAsync(t => t.Id == teacherId);
        if (teacher is not { Status: TeacherStatus.Active, PhoneNumber: { } phoneNumber }) return false;

        var now = clock.UtcNow;
        var job = await db.NotificationJobs.SingleOrDefaultAsync(j =>
            j.Type == type && j.ReferenceType == referenceType && j.ReferenceId == referenceId);
        if (job is null)
        {
            db.NotificationJobs.Add(NotificationJob.Create(type, phoneNumber, referenceType, referenceId, scheduledAt, now));
            return true;
        }

        if (job.Status is NotificationJobStatus.Pending or NotificationJobStatus.Processing) return true;

        job.Requeue(phoneNumber, scheduledAt, now);
        return true;
    }

    public async Task CancelPendingAsync(string referenceType, Guid referenceId)
    {
        var pendingJobs = await db.NotificationJobs
            .Where(j => j.ReferenceType == referenceType && j.ReferenceId == referenceId &&
                        (j.Status == NotificationJobStatus.Pending || j.Status == NotificationJobStatus.Processing))
            .ToListAsync();

        foreach (var job in pendingJobs)
        {
            job.Cancel(clock.UtcNow);
        }
    }

    public async Task CancelPendingForRecipientAsync(string phoneNumber)
    {
        var pendingJobs = await db.NotificationJobs
            .Where(j => j.RecipientPhoneNumber == phoneNumber &&
                        (j.Status == NotificationJobStatus.Pending || j.Status == NotificationJobStatus.Processing))
            .ToListAsync();

        foreach (var job in pendingJobs)
        {
            job.Cancel(clock.UtcNow);
        }
    }

    public async Task MovePendingToNewNumberAsync(string previousPhoneNumber, string newPhoneNumber)
    {
        var pendingJobs = await db.NotificationJobs
            .Where(j => j.RecipientPhoneNumber == previousPhoneNumber && j.Status == NotificationJobStatus.Pending &&
                        !NotificationJobRecipients.StaffTypes.Contains(j.Type))
            .ToListAsync();

        foreach (var job in pendingJobs)
        {
            job.ChangeRecipient(newPhoneNumber, clock.UtcNow);
        }
    }

    public async Task ScheduleLessonRemindersAsync(Guid lessonId, DateTimeOffset startAt, Guid guardianId, bool restored = false)
    {
        var settings = await NotificationAutomationSettings.GetCurrentAsync(db);
        var now = clock.UtcNow;
        foreach (var reminder in LessonReminderPlan.For(startAt, settings, clock.SchoolTimeZone, now))
        {
            if (!restored)
                await ScheduleAsync(reminder.Type, "lesson", lessonId, guardianId, reminder.SendAt);
            else if (reminder.SendAt > now)
                await ScheduleRepeatableAsync(reminder.Type, "lesson", lessonId, guardianId, reminder.SendAt);
        }
    }

    public async Task ScheduleUpcomingLessonRemindersAsync(Guid guardianId)
    {
        var settings = await NotificationAutomationSettings.GetCurrentAsync(db);
        if (!settings.IsEnabled) return;

        var studentIds = await db.StudentGuardians
            .Where(sg => sg.GuardianId == guardianId)
            .Select(sg => sg.StudentId)
            .ToListAsync();

        await SyncStudentsAsync(studentIds, settings, onlyGuardianId: guardianId);
    }

    public async Task SyncLessonRemindersAsync(NotificationAutomationSettings settings)
    {
        if (!settings.IsEnabled)
        {
            var pending = await db.NotificationJobs
                .Where(j => LessonReminderPlan.Types.Contains(j.Type) && j.Status == NotificationJobStatus.Pending)
                .ToListAsync();
            foreach (var job in pending) job.Cancel(clock.UtcNow);
            return;
        }

        var now = clock.UtcNow;
        var studentIds = await db.Lessons.Where(l => l.StartAt > now).Select(l => l.StudentId).Distinct().ToListAsync();
        await SyncStudentsAsync(studentIds, settings, onlyGuardianId: null);
    }

    private async Task SyncStudentsAsync(
        List<Guid> studentIds, NotificationAutomationSettings settings, Guid? onlyGuardianId)
    {
        var now = clock.UtcNow;
        foreach (var studentId in studentIds)
        {
            // Ders hatırlatması yalnızca birincil veliye gider (LessonSeriesFeatures ile aynı kural).
            if (await PrimaryGuardianResolver.ResolveAsync(db, studentId) is not { } guardianId) continue;
            if (onlyGuardianId is { } only && only != guardianId) continue;
            var guardian = await db.Guardians.SingleOrDefaultAsync(g => g.Id == guardianId);
            if (guardian is null || !guardian.NotificationConsent) continue;

            var lessons = await db.Lessons
                .Where(l => l.StudentId == studentId && l.StartAt > now &&
                            (l.Status == LessonStatus.Normal || l.Status == LessonStatus.Makeup))
                .Select(l => new { l.Id, l.StartAt })
                .ToListAsync();
            var lessonIds = lessons.Select(l => l.Id).ToList();
            var existingJobs = await db.NotificationJobs
                .Where(j => LessonReminderPlan.Types.Contains(j.Type) && j.ReferenceType == "lesson" &&
                            lessonIds.Contains(j.ReferenceId))
                .ToDictionaryAsync(j => (j.ReferenceId, j.Type));

            foreach (var lesson in lessons)
            {
                var plan = LessonReminderPlan.For(lesson.StartAt, settings, clock.SchoolTimeZone, now)
                    .ToDictionary(reminder => reminder.Type, reminder => reminder.SendAt);
                foreach (var type in LessonReminderPlan.Types)
                {
                    var job = existingJobs.GetValueOrDefault((lesson.Id, type));
                    if (!plan.TryGetValue(type, out var sendAt))
                    {
                        if (job?.Status == NotificationJobStatus.Pending) job.Cancel(now);
                        continue;
                    }

                    if (job?.Status == NotificationJobStatus.Pending)
                    {
                        if (job.ScheduledAt != sendAt) job.Reschedule(sendAt, now);
                        if (job.RecipientPhoneNumber != guardian.PhoneNumber) job.ChangeRecipient(guardian.PhoneNumber, now);
                        continue;
                    }

                    // Hatırlatma anı geçmişse geç kalmış hatırlatma gönderme.
                    if (sendAt <= now) continue;

                    if (job is null)
                        db.NotificationJobs.Add(NotificationJob.Create(
                            type, guardian.PhoneNumber, "lesson", lesson.Id, sendAt, now));
                    // Ders hâlâ geçerli olduğuna göre iptal onay/otomasyon kapanmasından ya da
                    // önceki ayardan geldi. Gönderilmiş/başarısız satıra dokunulmaz.
                    else if (job.Status == NotificationJobStatus.Cancelled)
                        job.Reactivate(guardian.PhoneNumber, sendAt, now);
                }
            }
        }
    }
}
