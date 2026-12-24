using Abdera.Api.Shared;

namespace Abdera.Api.Modules.Messaging.Domain;

// docs/03-erd.md - Messaging > notification_jobs. docs/05-state-models.md durum makinesi
// burada uygulanır. UNIQUE (type, reference_type, reference_id) veritabanı kısıtı A5'in
// idempotency garantisi - aynı ders için ikinci bir hatırlatma job'ı DB seviyesinde engellenir.
public class NotificationJob
{
    public Guid Id { get; private set; }
    public NotificationJobType Type { get; private set; }
    public string RecipientPhoneNumber { get; private set; } = null!;
    public string ReferenceType { get; private set; } = null!;
    public Guid ReferenceId { get; private set; }
    public DateTimeOffset ScheduledAt { get; private set; }
    public NotificationJobStatus Status { get; private set; } = NotificationJobStatus.Pending;
    public int AttemptCount { get; private set; }
    public string? LastError { get; private set; }
    public DateTimeOffset? SentAt { get; private set; }
    public DateTimeOffset CreatedAt { get; private set; }
    public DateTimeOffset UpdatedAt { get; private set; }

    private NotificationJob() { }

    public static NotificationJob Create(
        NotificationJobType type, string recipientPhoneNumber, string referenceType, Guid referenceId,
        DateTimeOffset scheduledAt, DateTimeOffset now)
    {
        if (string.IsNullOrWhiteSpace(recipientPhoneNumber))
            throw new ArgumentException("Alıcı telefon numarası boş olamaz.", nameof(recipientPhoneNumber));

        return new NotificationJob
        {
            Id = Guid.NewGuid(),
            Type = type,
            RecipientPhoneNumber = recipientPhoneNumber,
            ReferenceType = referenceType,
            ReferenceId = referenceId,
            ScheduledAt = scheduledAt,
            Status = NotificationJobStatus.Pending,
            AttemptCount = 0,
            CreatedAt = now,
            UpdatedAt = now,
        };
    }

    public void Claim(DateTimeOffset now)
    {
        if (Status != NotificationJobStatus.Pending)
            throw new ConflictException($"'{Status}' durumundaki bir job işlenmek üzere alınamaz.");

        Status = NotificationJobStatus.Processing;
        AttemptCount++;
        UpdatedAt = now;
    }

    // Kuyruğa girmeden gönderilmiş mesajın sonucu (karşılama mesajı, BK). Hiçbir an Pending olmaz,
    // yoksa dispatcher aynı mesajı ikinci kez gönderirdi. error null ise mesaj gitmiştir.
    public void RecordDirectSend(string recipientPhoneNumber, string? error, DateTimeOffset now)
    {
        if (Status == NotificationJobStatus.Processing)
            throw new ConflictException("Gönderilmekte olan bir job'ın sonucu dışarıdan yazılamaz.");

        RecipientPhoneNumber = recipientPhoneNumber;
        ScheduledAt = now;
        AttemptCount++;
        Status = error is null ? NotificationJobStatus.Sent : NotificationJobStatus.Failed;
        LastError = error;
        SentAt = error is null ? now : null;
        UpdatedAt = now;
    }

    public void MarkSent(DateTimeOffset now)
    {
        Status = NotificationJobStatus.Sent;
        SentAt = now;
        UpdatedAt = now;
    }

    // docs/05-state-models.md: "FAILED -> PENDING geçişi attempt_count < MaxAttempts olduğu
    // sürece otomatik; limit aşılınca job FAILED kalır ve yönetici panelinde 'yeniden dene'
    // ile elle tetiklenir."
    public void MarkFailed(string error, int maxAttempts, DateTimeOffset now)
    {
        LastError = error;
        UpdatedAt = now;
        Status = AttemptCount < maxAttempts ? NotificationJobStatus.Pending : NotificationJobStatus.Failed;
    }

    // docs/10-decisions.md A4: ders değişince/iptal olunca bekleyen job iptal edilir.
    public void Cancel(DateTimeOffset now)
    {
        if (Status is NotificationJobStatus.Sent or NotificationJobStatus.Cancelled) return;

        Status = NotificationJobStatus.Cancelled;
        UpdatedAt = now;
    }

    // Velinin numarası değişti: bekleyen mesaj yeni numaraya gider (docs/10-decisions.md BH1).
    public void ChangeRecipient(string recipientPhoneNumber, DateTimeOffset now)
    {
        if (Status != NotificationJobStatus.Pending)
            throw new ConflictException($"'{Status}' durumundaki bir job'ın alıcısı değiştirilemez.");

        RecipientPhoneNumber = recipientPhoneNumber;
        UpdatedAt = now;
    }

    // docs/06-whatsapp.md A6: sessiz saat dışındaki job, bir sonraki pencere başına ötelenir.
    public void Reschedule(DateTimeOffset newScheduledAt, DateTimeOffset now)
    {
        ScheduledAt = newScheduledAt;
        UpdatedAt = now;
    }

    // UNIQUE (type, reference_type, reference_id) iptal edilmiş job'ın yerine yenisini
    // eklemeye izin vermez; veli bildirim onayını yeniden açınca aynı satır geri kuyruğa alınır.
    public void Reactivate(string recipientPhoneNumber, DateTimeOffset scheduledAt, DateTimeOffset now)
    {
        if (Status != NotificationJobStatus.Cancelled)
            throw new ConflictException($"Yalnızca '{NotificationJobStatus.Cancelled}' durumundaki bir job yeniden kurulabilir.");

        RecipientPhoneNumber = recipientPhoneNumber;
        ScheduledAt = scheduledAt;
        Status = NotificationJobStatus.Pending;
        AttemptCount = 0;
        LastError = null;
        UpdatedAt = now;
    }

    // Aidat hatırlatması aynı aidat için tekrar gönderilebilir. UNIQUE (type, reference_type,
    // reference_id) ikinci satıra izin vermediği için aynı satır yeniden kuyruğa alınır; önceki
    // gönderimler whatsapp_messages'ta kalır.
    public void Requeue(string recipientPhoneNumber, DateTimeOffset scheduledAt, DateTimeOffset now)
    {
        if (Status is NotificationJobStatus.Pending or NotificationJobStatus.Processing)
            throw new ConflictException($"'{Status}' durumundaki bir job yeniden kuyruğa alınamaz.");

        RecipientPhoneNumber = recipientPhoneNumber;
        ScheduledAt = scheduledAt;
        Status = NotificationJobStatus.Pending;
        AttemptCount = 0;
        LastError = null;
        SentAt = null;
        UpdatedAt = now;
    }

    // Master prompt: "failed jobs must remain visible" - Admin, deneme limitine bakmaksızın
    // elle yeniden kuyruğa alabilir.
    public void RetryManually(DateTimeOffset now)
    {
        if (Status != NotificationJobStatus.Failed)
            throw new ConflictException($"Yalnızca '{NotificationJobStatus.Failed}' durumundaki bir job yeniden denenebilir.");

        Status = NotificationJobStatus.Pending;
        UpdatedAt = now;
    }
}
