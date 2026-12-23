using Abdera.Api.Modules.Auth.Domain;
using Abdera.Api.Modules.Messaging.Domain;
using Abdera.Api.Modules.Ops.Domain;
using Abdera.Api.Shared;
using Microsoft.EntityFrameworkCore;

namespace Abdera.Api.Modules.Messaging.Features;

// INotificationScheduler'ın (veliye WhatsApp) ekran içi karşılığı: diğer modüller personele
// bildirim düşürmek için Messaging'in iç tablolarına değil bu porta bağlanır.
//
// Kaydı ekler ama SaveChanges ÇAĞIRMAZ - çağıran handler zaten kendi değişikliğini (dersin
// yeni satırı, audit kaydı) tek transaction'da yazıyor; bildirimin de aynı transaction'a
// girmesi "ders taşındı ama bildirim düşmedi" ayrışmasını imkânsız kılar.
public interface IStaffNotifier
{
    /// <param name="whatsAppAt">Verilirse ve öğretmen bu başlıkta WhatsApp istiyorsa (AN) aynı
    /// bildirim o anda WhatsApp'la da gider. Yalnızca yeni açılan satır için.</param>
    /// <returns>Bildirim eklendiyse true; öğretmenin giriş hesabı yoksa (Teacher.UserId null) false.</returns>
    Task<bool> NotifyTeacherAsync(
        Guid teacherId,
        StaffNotificationType type,
        string title,
        string body,
        string referenceType,
        Guid referenceId,
        DateTimeOffset? whatsAppAt = null);

    // Ders değişikliği (iptal / saat değişikliği / telafi) kullanıcı isteği: "bildirim gelsin,
    // mail gelsin". Alıcılar dersin öğretmeni + tüm aktif yöneticiler; işlemi yapan kişinin
    // kendisine düşmez (kendi yaptığı değişikliği ona bildirmek gürültü olur).
    // Ekran içi satırı ekler, e-postayı KUYRUĞA alır - gönderim FlushEmailsAsync ile,
    // SaveChanges başarılı olduktan SONRA yapılır ki kaydedilmemiş bir değişiklik için e-posta gitmesin.
    // resurface: aynı ders yeniden iptal edilip geri konabilir (AZ). (kullanıcı, tür, ders) başına tek
    // satır olduğu için ikinci olay yeni satır açamaz; var olan satır yeni metinle okunmamışa döner ve
    // dış kanallardan yeniden gider. Verilmezse ikinci olay sessizce atlanır.
    Task<int> NotifyLessonStaffAsync(
        Guid teacherId,
        Guid? actorUserId,
        StaffNotificationType type,
        string title,
        string body,
        string referenceType,
        Guid referenceId,
        bool resurface = false);

    // Yalnızca yöneticilerin karara bağlayacağı iş (veli talebi, BI): ekran içi satır + e-posta tercihi
    // açıksa e-posta. WhatsApp'a çıkmaz - personel şablonu "ders programı değişti" der, burada henüz
    // değişen bir şey yoktur.
    Task NotifyAdminsAsync(StaffNotificationType type, string title, string body, string referenceType, Guid referenceId);

    // Tekrarlayan hatırlatma (olay değil, süren bir eksik): aynı referans için satır yoksa
    // açar, varsa metnini günceller - böylece zil "3 dersin notu eksik" yerine her ders için
    // ayrı bir satır göstermez. resurfaceIfSurfacedBefore verilir ve hatırlatma en son o andan
    // önce öne çıkmışsa (CreatedAt - RefreshReminder her öne çıkışta tazeler) okunmamışa döner.
    // UpdatedAt değil: tur her tik'te metni tazelediği için UpdatedAt hep yeni kalır ve
    // "birkaç günde bir dürt" eşiği hiç aşılmazdı.
    /// <returns>Hatırlatma gerçekten düştüyse (yeni açıldı veya okunmamışa döndü) true.</returns>
    Task<bool> RemindTeacherAsync(
        Guid teacherId,
        StaffNotificationType type,
        string title,
        string body,
        string referenceType,
        Guid referenceId,
        DateTimeOffset? resurfaceIfSurfacedBefore = null);

    // Var olan hatırlatmanın metnini sessizce tazeler: satır AÇMAZ, okunmuşu okunmamışa
    // DÖNDÜRMEZ. Öğretmen bir eksiği kapattığında zildeki metin hâlâ o dersi saymasın diye
    // (LessonNoteReminderJob.RefreshForTeacherAsync); dürtmek turun işi.
    /// <returns>Güncellenecek bir satır varsa true.</returns>
    Task<bool> RefreshTeacherReminderTextAsync(
        Guid teacherId, StaffNotificationType type, string title, string body, string referenceType, Guid referenceId);

    // Hatırlatılacak bir şey kalmadığında (öğretmen eksikleri tamamladı) bekleyen hatırlatmayı
    // okundu sayar - aksi hâlde zil rozeti bitmiş bir iş için saymaya devam ederdi.
    /// <returns>Okunmamış bir hatırlatma kapatıldıysa true.</returns>
    Task<bool> ClearTeacherReminderAsync(
        Guid teacherId, StaffNotificationType type, string referenceType, Guid referenceId);

    // Referansa bağlı okunmamış hatırlatmayı KİM alıcı olursa olsun kapatır. Yoklama
    // hatırlatması dersin öğretmenine düşer, ama yoklamayı yönetici de girebilir ya da ders
    // sonradan başka öğretmene geçebilir - kapatan yolun alıcıyı bilmesi gerekmesin.
    /// <returns>Kapatılan satır sayısı.</returns>
    Task<int> ClearReminderForAllAsync(StaffNotificationType type, string referenceType, Guid referenceId);

    // Hâlâ açık (okunmamış) hatırlatmaların referansları - tur, artık geçerli olmayanları
    // (örn. iptal edilen dersin yoklama sorusu) kapatabilsin diye.
    Task<List<Guid>> OpenReminderReferenceIdsAsync(StaffNotificationType type, string referenceType);

    // Kuyruktaki e-postaları gönderir. Hata isteği düşürmez: değişiklik zaten kaydedildi ve
    // ekran içi bildirim yerinde; e-posta en iyi çabadır, başarısızlık loglanır.
    Task FlushEmailsAsync(CancellationToken cancellationToken = default);
}

public class StaffNotifier(
    AbderaDbContext db, IClock clock, IEmailSender emailSender, ILogger<StaffNotifier> logger) : IStaffNotifier
{
    private readonly List<(string To, string Subject, string Body)> _pendingEmails = [];

    public async Task<bool> NotifyTeacherAsync(
        Guid teacherId,
        StaffNotificationType type,
        string title,
        string body,
        string referenceType,
        Guid referenceId,
        DateTimeOffset? whatsAppAt = null)
    {
        if (await ResolveTeacherUserIdAsync(teacherId) is not { } recipientId) return false;

        // Aynı olayın ikinci kez düşmesini veritabanı kısıtı da engelliyor; buradaki kontrol
        // istisnayı hiç doğurmadan sessizce geçmek için (örn. bir isteğin yeniden denenmesi).
        var alreadyExists = await db.StaffNotifications.AnyAsync(notification =>
            notification.UserId == recipientId &&
            notification.Type == type &&
            notification.ReferenceType == referenceType &&
            notification.ReferenceId == referenceId);
        if (alreadyExists) return false;

        var notification = StaffNotification.Create(
            recipientId, type, title, body, referenceType, referenceId, clock.UtcNow);
        db.StaffNotifications.Add(notification);
        if (whatsAppAt is { } sendAt)
            await QueueWhatsAppAsync(notification, sendAt, skipPhoneNumber: null);
        return true;
    }

    // AN: ekran içi satırın WhatsApp kopyası. Job'ın referansı satırın kendisi - (kullanıcı, olay)
    // başına tek satır olduğu için A5'in UNIQUE (type, reference_type, reference_id) anahtarı
    // bir olayın birden fazla alıcısını taşıyabilir. Satır id'si Create'te üretildiği için
    // SaveChanges'ten önce de bilinir; job ile satır çağıranın tek transaction'ında yazılır.
    //
    // Aynı numaraya aynı olay için ikinci mesaj gitmez: okul sahibi hem yönetici hem öğretmen
    // hesabına aynı numarayı yazabilir (iki hesap - kullanıcı kararı), ders taşınınca iki satır
    // açılır ama telefonuna tek mesaj düşer. skipPhoneNumber: işlemi yapanın numarası - kendi
    // yaptığı değişikliği WhatsApp'tan da öğrenmesin.
    private async Task QueueWhatsAppAsync(StaffNotification notification, DateTimeOffset sendAt, string? skipPhoneNumber)
    {
        if (StaffAlertTopics.For(notification.Type) is not { } topic) return;
        var jobType = topic switch
        {
            StaffAlertTopic.LessonChanges => NotificationJobType.StaffLessonChange,
            StaffAlertTopic.AttendanceMissing => NotificationJobType.StaffAttendanceCheck,
            // Veli yanıtı kendi job tipiyle gider (TeacherRsvpAlert, AK) - burada ikinci kez değil.
            _ => (NotificationJobType?)null,
        };
        if (jobType is null) return;

        if (await StaffContacts.ResolveAsync(db, notification.UserId) is not { PhoneNumber: { } phoneNumber } recipient) return;
        if (phoneNumber == skipPhoneNumber) return;
        if (!await StaffContacts.WantsWhatsAppAsync(db, recipient.UserId, recipient.Role, topic)) return;
        // Tekilleştirme ChangeTracker'daki eklenmiş satırlardan: bir instance alanı ChangeTracker.Clear()
        // sonrası yeniden denemede (AttendanceReminderJob) eski denemenin izini taşır ve job'ı yutardı.
        var siblingIds = db.StaffNotifications.Local
            .Where(item => item.Type == notification.Type && item.ReferenceType == notification.ReferenceType &&
                           item.ReferenceId == notification.ReferenceId && item.Id != notification.Id)
            .Select(item => item.Id)
            .ToHashSet();
        if (db.NotificationJobs.Local.Any(job =>
                job.Type == jobType && job.RecipientPhoneNumber == phoneNumber && siblingIds.Contains(job.ReferenceId)))
            return;

        // Yeniden öne çıkan satırın (resurface) job'ı zaten var; A5 anahtarı ikincisine izin vermez.
        // Bekleyen job'a dokunulmaz, mesaj gönderim anındaki satır metnini yazar.
        var existingJob = await db.NotificationJobs.SingleOrDefaultAsync(job =>
            job.Type == jobType && job.ReferenceType == StaffNotificationJobs.ReferenceType && job.ReferenceId == notification.Id);
        if (existingJob is not null)
        {
            if (existingJob.Status is not (NotificationJobStatus.Pending or NotificationJobStatus.Processing))
                existingJob.Requeue(phoneNumber, sendAt, clock.UtcNow);
            return;
        }

        db.NotificationJobs.Add(NotificationJob.Create(
            jobType.Value, phoneNumber, StaffNotificationJobs.ReferenceType, notification.Id, sendAt, clock.UtcNow));
    }

    public async Task<int> NotifyLessonStaffAsync(
        Guid teacherId,
        Guid? actorUserId,
        StaffNotificationType type,
        string title,
        string body,
        string referenceType,
        Guid referenceId,
        bool resurface = false)
    {
        var teacherUserId = await db.Teachers
            .Where(teacher => teacher.Id == teacherId)
            .Select(teacher => teacher.UserId)
            .SingleOrDefaultAsync();

        var recipients = await db.Users
            .Where(user => user.IsActive && (user.Role == UserRole.Admin || user.Id == teacherUserId))
            .Where(user => actorUserId == null || user.Id != actorUserId)
            .Select(user => new { user.Id, user.Email })
            .ToListAsync();

        var actorPhoneNumber = actorUserId is { } actorId
            ? (await StaffContacts.ResolveAsync(db, actorId))?.PhoneNumber
            : null;
        var topic = StaffAlertTopics.For(type);

        var added = 0;
        foreach (var recipient in recipients)
        {
            var notification = await db.StaffNotifications.SingleOrDefaultAsync(item =>
                item.UserId == recipient.Id &&
                item.Type == type &&
                item.ReferenceType == referenceType &&
                item.ReferenceId == referenceId);
            if (notification is not null)
            {
                if (!resurface) continue;
                notification.RefreshReminder(title, body, clock.UtcNow, resurface: true);
            }
            else
            {
                notification = StaffNotification.Create(
                    recipient.Id, type, title, body, referenceType, referenceId, clock.UtcNow);
                db.StaffNotifications.Add(notification);
            }

            // E-posta ve WhatsApp kişinin tercihine bağlı (AN); ekran içi satır her zaman açılır.
            var wantsEmail = topic is not { } emailTopic || await StaffContacts.WantsEmailAsync(db, recipient.Id, emailTopic);
            if (wantsEmail && !string.IsNullOrWhiteSpace(recipient.Email))
                _pendingEmails.Add((recipient.Email, $"Abdera · {title}", $"{title}\n\n{body}\n\nAyrıntı için Abdera'da Ders Programı ekranına bakabilirsin."));
            await QueueWhatsAppAsync(notification, clock.UtcNow, actorPhoneNumber);
            added++;
        }

        return added;
    }

    public async Task NotifyAdminsAsync(StaffNotificationType type, string title, string body, string referenceType, Guid referenceId)
    {
        var admins = await db.Users
            .Where(user => user.IsActive && user.Role == UserRole.Admin)
            .Select(user => new { user.Id, user.Email })
            .ToListAsync();
        foreach (var admin in admins)
        {
            db.StaffNotifications.Add(StaffNotification.Create(admin.Id, type, title, body, referenceType, referenceId, clock.UtcNow));
            if (!string.IsNullOrWhiteSpace(admin.Email) &&
                await StaffContacts.WantsEmailAsync(db, admin.Id, StaffAlertTopic.LessonChanges))
                _pendingEmails.Add((admin.Email, $"Abdera · {title}", $"{title}\n\n{body}\n\nAbdera'da Talepler ekranından onaylayabilir ya da reddedebilirsin."));
        }
    }

    public async Task<bool> RemindTeacherAsync(
        Guid teacherId,
        StaffNotificationType type,
        string title,
        string body,
        string referenceType,
        Guid referenceId,
        DateTimeOffset? resurfaceIfSurfacedBefore = null)
    {
        if (await ResolveTeacherUserIdAsync(teacherId) is not { } recipientId) return false;

        var existing = await db.StaffNotifications.SingleOrDefaultAsync(notification =>
            notification.UserId == recipientId &&
            notification.Type == type &&
            notification.ReferenceType == referenceType &&
            notification.ReferenceId == referenceId);

        if (existing is null)
        {
            db.StaffNotifications.Add(StaffNotification.Create(
                recipientId, type, title, body, referenceType, referenceId, clock.UtcNow));
            return true;
        }

        var resurface = resurfaceIfSurfacedBefore is { } threshold && existing.CreatedAt < threshold;
        existing.RefreshReminder(title, body, clock.UtcNow, resurface);
        return resurface;
    }

    public async Task<bool> RefreshTeacherReminderTextAsync(
        Guid teacherId, StaffNotificationType type, string title, string body, string referenceType, Guid referenceId)
    {
        if (await ResolveTeacherUserIdAsync(teacherId) is not { } recipientId) return false;

        var existing = await db.StaffNotifications.SingleOrDefaultAsync(notification =>
            notification.UserId == recipientId &&
            notification.Type == type &&
            notification.ReferenceType == referenceType &&
            notification.ReferenceId == referenceId);
        if (existing is null) return false;

        existing.RefreshReminder(title, body, clock.UtcNow, resurface: false);
        return true;
    }

    public async Task<bool> ClearTeacherReminderAsync(
        Guid teacherId, StaffNotificationType type, string referenceType, Guid referenceId)
    {
        if (await ResolveTeacherUserIdAsync(teacherId) is not { } recipientId) return false;

        var existing = await db.StaffNotifications.SingleOrDefaultAsync(notification =>
            notification.UserId == recipientId &&
            notification.Type == type &&
            notification.ReferenceType == referenceType &&
            notification.ReferenceId == referenceId);
        if (existing is null || existing.ReadAt is not null) return false;

        existing.MarkRead(clock.UtcNow);
        return true;
    }

    public async Task<int> ClearReminderForAllAsync(StaffNotificationType type, string referenceType, Guid referenceId)
    {
        var open = await db.StaffNotifications
            .Where(notification =>
                notification.Type == type &&
                notification.ReferenceType == referenceType &&
                notification.ReferenceId == referenceId &&
                notification.ReadAt == null)
            .ToListAsync();
        foreach (var notification in open) notification.MarkRead(clock.UtcNow);
        return open.Count;
    }

    public Task<List<Guid>> OpenReminderReferenceIdsAsync(StaffNotificationType type, string referenceType) =>
        db.StaffNotifications
            .Where(notification =>
                notification.Type == type &&
                notification.ReferenceType == referenceType &&
                notification.ReadAt == null)
            .Select(notification => notification.ReferenceId)
            .Distinct()
            .ToListAsync();

    // Öğretmenin giriş hesabı olmayabilir (Teacher.UserId nullable - yalnızca yönetici
    // tarafından yönetilen öğretmen). Bildirimi görecek bir ekran yoksa satır da açılmaz.
    private async Task<Guid?> ResolveTeacherUserIdAsync(Guid teacherId) =>
        await db.Teachers
            .Where(teacher => teacher.Id == teacherId)
            .Select(teacher => teacher.UserId)
            .SingleOrDefaultAsync();

    public async Task FlushEmailsAsync(CancellationToken cancellationToken = default)
    {
        var batch = _pendingEmails.ToList();
        _pendingEmails.Clear();
        foreach (var (to, subject, body) in batch)
        {
            try
            {
                await emailSender.SendAsync([to], subject, body, cancellationToken);
            }
            catch (Exception ex)
            {
                logger.LogWarning(ex, "Personel e-postası gönderilemedi: {Subject}", subject);
            }
        }
    }
}
