using Abdera.Api.Modules.Attendance.Domain;
using Abdera.Api.Modules.Messaging.Domain;
using Abdera.Api.Modules.Messaging.Features;
using Abdera.Api.Modules.Ops.Domain;
using Abdera.Api.Modules.Ops.Infrastructure;
using Abdera.Api.Modules.People.Domain;
using Abdera.Api.Modules.People.Features;
using Abdera.Api.Modules.Scheduling.Domain;
using Abdera.Api.Shared;
using Microsoft.EntityFrameworkCore;

namespace Abdera.Api.Modules.Messaging.Infrastructure;

// docs/00-master-prompt.md: "A scheduler runs approximately once per minute and claims due
// jobs safely. Use a transaction and a locking strategy such as FOR UPDATE SKIP LOCKED."
// docs/06-whatsapp.md sequence diagram'ının worker tarafı - CLAUDE.md'nin Spring Scheduler
// karşılığı: BackgroundService + PeriodicTimer, ek kütüphane (Hangfire/Quartz) yok.
public class NotificationDispatcher(IServiceScopeFactory scopeFactory, ILogger<NotificationDispatcher> logger, IConfiguration config, JobHeartbeatRecorder heartbeat) : BackgroundService
{
    private const int BatchSize = 20;

    // Bu süredir PROCESSING'de duran job'ın gönderimi yarıda kalmıştır (uygulama kapandı, veritabanı
    // koptu). Tek gönderici turun başında baktığı için kendi süren işini asla geri almaz; pay,
    // deploy sırasında kısa süre yan yana duran iki kopya içindir.
    private static readonly TimeSpan InterruptedAfter = TimeSpan.FromMinutes(15);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        // Varsayılan 60s (master prompt: "runs approximately once per minute"). Test'lerin
        // gerçek bir dakika beklemeden dispatcher'ı doğrulayabilmesi için yapılandırılabilir -
        // bkz. AbderaWebApplicationFactory'nin Notifications:DispatchIntervalSeconds override'ı.
        var intervalSeconds = config.GetValue("Notifications:DispatchIntervalSeconds", 60);
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(intervalSeconds));
        do
        {
            await DispatchOnceAsync(stoppingToken);
        }
        while (await timer.WaitForNextTickAsync(stoppingToken));
    }

    private async Task DispatchOnceAsync(CancellationToken cancellationToken)
    {
        try
        {
            using var scope = scopeFactory.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<AbderaDbContext>();
            var clock = scope.ServiceProvider.GetRequiredService<IClock>();
            var config = scope.ServiceProvider.GetRequiredService<IConfiguration>();

            var now = clock.UtcNow;
            var quietStart = TimeOnly.Parse(config["Notifications:QuietHoursStart"] ?? "21:00");
            var quietEnd = TimeOnly.Parse(config["Notifications:QuietHoursEnd"] ?? "09:00");
            var maxAttempts = config.GetValue("Notifications:MaxAttempts", 5);

            // docs/06-whatsapp.md idempotency özeti: "Job işleme (worker eşzamanlılığı) ->
            // FOR UPDATE SKIP LOCKED - iki worker aynı job'ı asla iki kez işlemez." Kilit,
            // yalnızca bu transaction içinde tutulur; gönderim (yavaş I/O) transaction DIŞINDA yapılır.
            var pendingStatus = NotificationJobStatus.Pending.ToString();
            var processingStatus = NotificationJobStatus.Processing.ToString();
            var claimedJobIds = new List<Guid>();

            await using (var transaction = await db.Database.BeginTransactionAsync(cancellationToken))
            {
                // Yarıda kalanlar önce kuyruğa döner (deneme hakkı bittiyse Failed olup görünür kalır);
                // dersi geçmiş olanı aşağıdaki olağan kontrol iptal eder.
                var interruptedBefore = now - InterruptedAfter;
                var interruptedJobs = await db.NotificationJobs
                    .FromSqlInterpolated($@"
                        SELECT * FROM notification_jobs
                        WHERE status = {processingStatus} AND updated_at < {interruptedBefore}
                        FOR UPDATE SKIP LOCKED")
                    .ToListAsync(cancellationToken);
                foreach (var job in interruptedJobs)
                    job.MarkFailed("Gönderim yarıda kaldı.", maxAttempts, now);
                await db.SaveChangesAsync(cancellationToken);

                var dueJobs = await db.NotificationJobs
                    .FromSqlInterpolated($@"
                        SELECT * FROM notification_jobs
                        WHERE status = {pendingStatus} AND scheduled_at <= {now}
                        ORDER BY scheduled_at
                        LIMIT {BatchSize}
                        FOR UPDATE SKIP LOCKED")
                    .ToListAsync(cancellationToken);

                foreach (var job in dueJobs)
                {
                    // A6: sessiz saat yalnızca cron kaynaklı tiplere uygulanır; burada (gönderimden
                    // hemen önce) kontrol edilir ki worker uzun süre çalışmasa da doğru davransın.
                    if (QuietHours.AppliesTo(job.Type))
                    {
                        var localTime = TimeOnly.FromDateTime(clock.ToSchoolLocal(now).DateTime);
                        if (QuietHours.IsWithinQuietHours(localTime, quietStart, quietEnd))
                        {
                            var nextWindow = QuietHours.ResolveSendTime(now, clock.SchoolTimeZone, quietStart, quietEnd);
                            job.Reschedule(nextWindow, now);
                            continue;
                        }
                    }

                    job.Claim(now);
                    claimedJobIds.Add(job.Id);
                }

                await db.SaveChangesAsync(cancellationToken);
                await transaction.CommitAsync(cancellationToken);
            }

            foreach (var jobId in claimedJobIds)
            {
                await SendClaimedAsync(jobId, maxAttempts, cancellationToken);
            }

            await heartbeat.SucceededAsync(BackgroundJobs.NotificationDispatcher, cancellationToken);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            // Bir tur başarısız olursa uygulamayı düşürmez - bir sonraki tik'te tekrar dener.
            logger.LogError(ex, "Bildirim dağıtım turu başarısız oldu.");
            await heartbeat.FailedAsync(BackgroundJobs.NotificationDispatcher, ex, cancellationToken);
        }
    }

    // Her job kendi context'inde gönderilip hemen kaydedilir: birinin hatası aynı turdaki diğer
    // velilerin mesajını düşürmesin (2026-12-17'de dört hatırlatma böyle takılı kalmıştı).
    private async Task SendClaimedAsync(Guid jobId, int maxAttempts, CancellationToken cancellationToken)
    {
        try
        {
            using var scope = scopeFactory.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<AbderaDbContext>();
            var clock = scope.ServiceProvider.GetRequiredService<IClock>();
            var whatsAppClient = scope.ServiceProvider.GetRequiredService<IWhatsAppClient>();

            var job = await db.NotificationJobs.SingleOrDefaultAsync(j => j.Id == jobId, cancellationToken);
            // Tur sürerken ders iptal edildiyse job da iptal olmuştur.
            if (job is not { Status: NotificationJobStatus.Processing }) return;

            try
            {
                await SendOneAsync(job, db, clock, config, whatsAppClient, maxAttempts, logger, cancellationToken);
            }
            catch (Exception ex) when (!cancellationToken.IsCancellationRequested)
            {
                logger.LogError(ex, "Bildirim hazırlanırken beklenmeyen hata (job {JobId}).", jobId);
                job.MarkFailed("Mesaj hazırlanırken beklenmeyen bir hata oluştu.", maxAttempts, clock.UtcNow);
            }

            // İptal edilemez: mesaj gittikten sonra kapanan uygulama sonucu yazmadan çıkarsa aynı
            // mesaj ikinci kez gider.
            await db.SaveChangesAsync(CancellationToken.None);
        }
        catch (Exception ex) when (!cancellationToken.IsCancellationRequested)
        {
            // Sonuç yazılamadı; job PROCESSING'de kalır ve InterruptedAfter sonunda geri alınır.
            logger.LogError(ex, "Bildirim sonucu kaydedilemedi (job {JobId}).", jobId);
        }
    }

    private static async Task SendOneAsync(
        NotificationJob job, AbderaDbContext db, IClock clock, IConfiguration config, IWhatsAppClient whatsAppClient,
        int maxAttempts, ILogger logger, CancellationToken cancellationToken)
    {
        var now = clock.UtcNow;
        if (await IsForLessonNoLongerAheadAsync(job, db, now, cancellationToken) ||
            await IsAlreadyAnsweredAsync(job, db, cancellationToken))
        {
            job.Cancel(now);
            return;
        }

        // Alıcı mesajdan önce doğrulanır: mesaj kurucu veliyi numarasından bulur, bulamazsa fırlatır.
        Guid? guardianId = null;
        Guardian? welcomedGuardian = null;
        if (NotificationJobRecipients.IsStaff(job.Type))
        {
            // Personele giden job (AK, AN): numara job açıldıktan sonra silindiyse/değiştiyse, kişi
            // pasife alındıysa ya da o başlığın WhatsApp tercihini kapattıysa yeniden denemek
            // anlamsız - iptal et.
            if (!await StaffContacts.IsActiveStaffPhoneAsync(db, job.RecipientPhoneNumber, cancellationToken) ||
                !await StillWantedAsync(job, db))
            {
                job.Cancel(now);
                return;
            }
        }
        else
        {
            var guardian = await db.Guardians.SingleOrDefaultAsync(g => g.PhoneNumber == job.RecipientPhoneNumber, cancellationToken);
            if (guardian is null)
            {
                job.MarkFailed("Alıcı telefon numarasına ait veli bulunamadı.", maxAttempts, now);
                return;
            }

            // Karşılama mesajı borç açıkken onaysız da gider (R2); borç kapandıysa ikinci kez gitmez.
            var isWelcome = job.Type == NotificationJobType.GuardianWelcome;
            if (isWelcome ? !guardian.WelcomeMessagePending : !guardian.NotificationConsent)
            {
                // Onay kapalıyken bekleyen job'lar zaten iptal edilir (Guardians.UpdateAsync, opt-out);
                // buraya düşen bir job'ı yeniden denemek anlamsız - retry'ları tüketmeden iptal et.
                job.Cancel(now);
                return;
            }

            guardianId = guardian.Id;
            if (isWelcome) welcomedGuardian = guardian;
        }

        var message = await NotificationMessageBuilder.BuildAsync(job, db, clock, config);
        if (message is null)
        {
            // Personel mesajı kurulamıyorsa iş artık gereksizdir (yoklama arada girildi, ders iptal
            // oldu, bildirim satırı silindi) - hata değil; Mesaj Merkezi'nin "başarısız" uyarısını yakmasın.
            if (NotificationJobRecipients.IsStaff(job.Type))
            {
                job.Cancel(now);
                return;
            }

            job.MarkFailed("İlgili kayıt (ders/aidat) artık bulunamıyor veya bu tip için mesaj oluşturulamadı.", maxAttempts, now);
            return;
        }

        var template = await db.MessageTemplates.SingleOrDefaultAsync(t => t.Name == message.TemplateName && t.IsActive, cancellationToken);
        if (template is null)
        {
            job.MarkFailed($"'{message.TemplateName}' şablonu bulunamadı veya aktif değil.", maxAttempts, now);
            return;
        }

        var parameters = template.OrderParameters(message.Parameters, out var missing);
        if (missing.Count > 0)
        {
            job.MarkFailed(
                $"'{template.Name}' şablonundaki değişken(ler) bu bildirim için üretilmiyor: {string.Join(", ", missing)}.",
                maxAttempts, now);
            return;
        }

        // Gönderimden sonra hata verebilecek bir adım kalmasın: hata, gitmiş mesajı yeniden kuyruğa alırdı.
        var body = template.Render(message.Parameters);
        var result = await whatsAppClient.SendTemplateAsync(job.RecipientPhoneNumber, template.Name, parameters, message.ButtonPayloads, cancellationToken);
        if (result.Success)
        {
            job.MarkSent(now);
            // whatsapp_messages velinin konuşma geçmişidir; öğretmene giden mesaj job satırında kalır.
            if (guardianId is { } recipientGuardianId)
                db.WhatsAppMessages.Add(WhatsAppMessage.CreateOutbound(
                    job.Id, recipientGuardianId, template.Id, body, result.ProviderMessageId, now));
            if (welcomedGuardian is not null) GuardianWelcomeDebt.Close(db, welcomedGuardian, actorUserId: null, now);
        }
        else
        {
            logger.LogWarning("Bildirim gönderilemedi (job {JobId}, deneme {Attempt}): {Error}", job.Id, job.AttemptCount, result.Error);
            job.MarkFailed(result.Error ?? "Bilinmeyen hata", maxAttempts, now);
        }
    }

    // Veliye giden ders mesajları yalnızca önümüzdeki ders için anlamlıdır (AW10): yönetici geçmiş bir
    // dersin saatini düzeltince ya da worker bir süre durup geç kalınca veliye olmuş bitmiş ders için
    // "saati değişti" / "dersiniz var" gidiyordu. Ders satırı yoksa karar mesaj kurucunundur.
    private static async Task<bool> IsForLessonNoLongerAheadAsync(
        NotificationJob job, AbderaDbContext db, DateTimeOffset now, CancellationToken cancellationToken)
    {
        if (job.Type is not (NotificationJobType.LessonReminder or NotificationJobType.LessonReminderSameDay or NotificationJobType.LessonRescheduled or NotificationJobType.MakeupApproved))
            return false;

        var lesson = await db.Lessons.AsNoTracking()
            .Where(item => item.Id == job.ReferenceId)
            .Select(item => new { item.StartAt, item.Status })
            .SingleOrDefaultAsync(cancellationToken);
        return lesson is not null &&
               (lesson.StartAt <= now || lesson.Status is not (LessonStatus.Normal or LessonStatus.Makeup));
    }

    // BA2, BA9: hatırlatma katılımı sorar; veli uygulamadan (portal) ya da WhatsApp'tan kendisi yanıtladıysa
    // hiçbiri gitmez. Yöneticinin veli adına girdiği yanıtı veli görmemiştir: o yalnızca ikinci
    // hatırlatmayı durdurur. Dersin son değişikliğinden önceki yanıt sayılmaz: "gelemiyoruz" denip
    // iptal edilen ders geri konduysa o yanıt eskidir.
    private static async Task<bool> IsAlreadyAnsweredAsync(
        NotificationJob job, AbderaDbContext db, CancellationToken cancellationToken)
    {
        if (!LessonReminderPlan.IsLessonReminder(job.Type)) return false;

        var alreadyReminded = await db.NotificationJobs.AnyAsync(other =>
            other.Id != job.Id && LessonReminderPlan.Types.Contains(other.Type) &&
            other.ReferenceType == job.ReferenceType && other.ReferenceId == job.ReferenceId &&
            other.Status == NotificationJobStatus.Sent, cancellationToken);

        return await db.LessonRsvps
            .Where(rsvp => rsvp.LessonId == job.ReferenceId && rsvp.Response != RsvpResponse.Unknown &&
                           (alreadyReminded || rsvp.Source != RsvpSource.Admin))
            .Join(db.Guardians.Where(guardian => guardian.PhoneNumber == job.RecipientPhoneNumber),
                rsvp => rsvp.GuardianId, guardian => guardian.Id, (rsvp, _) => rsvp)
            .Join(db.Lessons, rsvp => rsvp.LessonId, lesson => lesson.Id, (rsvp, lesson) => new { rsvp.RespondedAt, lesson.UpdatedAt })
            .AnyAsync(row => row.RespondedAt >= row.UpdatedAt, cancellationToken);
    }

    // Tercih job kuyruktayken kapatıldıysa mesaj gitmez (AN). Veli yanıtı (TeacherRsvpAlert)
    // ders üzerinden referanslanır; diğer personel job'ları ekran içi satır üzerinden.
    private static async Task<bool> StillWantedAsync(NotificationJob job, AbderaDbContext db)
    {
        if (job.Type == NotificationJobType.TeacherRsvpAlert)
        {
            var teacherId = await db.Lessons.Where(lesson => lesson.Id == job.ReferenceId)
                .Select(lesson => (Guid?)lesson.TeacherId).SingleOrDefaultAsync();
            return teacherId is { } id && await StaffContacts.TeacherWantsWhatsAppAsync(db, id, StaffAlertTopic.GuardianRsvp);
        }

        var notification = await db.StaffNotifications.AsNoTracking()
            .Where(item => item.Id == job.ReferenceId)
            .Select(item => new { item.UserId, item.Type })
            .SingleOrDefaultAsync();
        if (notification is null || StaffAlertTopics.For(notification.Type) is not { } topic) return false;
        if (await StaffContacts.ResolveAsync(db, notification.UserId) is not { } recipient) return false;
        return recipient.PhoneNumber == job.RecipientPhoneNumber &&
               await StaffContacts.WantsWhatsAppAsync(db, recipient.UserId, recipient.Role, topic);
    }
}
