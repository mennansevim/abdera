using System.Text.Json;
using Abdera.Api.Modules.Auth.Domain;
using Abdera.Api.Modules.Messaging.Domain;
using Abdera.Api.Modules.Messaging.Features;
using Abdera.Api.Modules.People.Domain;
using Abdera.Api.Shared;
using Microsoft.EntityFrameworkCore;

namespace Abdera.Api.Modules.Messaging.Infrastructure;

// Tek seferlik (docs/10-decisions.md BK3): karşılama mesajı eskiden hiçbir yere kaydedilmiyordu.
// Gitmiş olanlar eldeki izlerden Mesaj Merkezi'ne yazılır; hiçbir mesaj GÖNDERİLMEZ. Kanıtı
// olmayan veli için satır uydurulmaz. İşaret satırı ve hata davranışı GuardianConsentBackfill ile aynı.
public static class GuardianWelcomeBackfill
{
    public const string MarkerAction = "maintenance.guardian_welcome_recorded";

    private class SentWelcome
    {
        public Guid GuardianId { get; set; }
        public DateTimeOffset SentAt { get; set; }
        public string? ProviderMessageId { get; set; }
    }

    public static async Task RunOnceAsync(WebApplication app)
    {
        using var scope = app.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AbderaDbContext>();
        var clock = scope.ServiceProvider.GetRequiredService<IClock>();
        var logger = scope.ServiceProvider.GetRequiredService<ILogger<Program>>();

        try
        {
            if (await db.AuditLogs.AnyAsync(log => log.Action == MarkerAction)) return;

            var recorded = await RecordPastSendsAsync(db);
            db.AuditLogs.Add(AuditLog.Record(
                null, MarkerAction, nameof(Guardian), Guid.Empty, clock.UtcNow,
                afterJson: JsonSerializer.Serialize(new { recordedMessages = recorded })));
            await db.SaveChangesAsync();

            logger.LogInformation("Karşılama mesajları: {Count} eski gönderim Mesaj Merkezi'ne yazıldı.", recorded);
        }
        catch (Exception exception)
        {
            logger.LogError(exception, "Eski karşılama mesajları Mesaj Merkezi'ne yazılamadı.");
        }
    }

    // Çağıran SaveChanges'i yapar. İki iz vardır:
    //   1. Meta'nın durum bildirimi: şifre üretilince mesaj hemen gider, bildirimi saniyeler içinde
    //      gelir. O numaraya giden, kaydı olmayan ilk mesaj karşılamadır. Giriş kodu (authentication)
    //      ve serbest metin (service) sayılmaz; kategori her bildirimde bulunmaz.
    //   2. Onaysız gönderimin audit satırı (guardian.welcome_message_sent), bildirimi yoksa da yeter.
    public static async Task<int> RecordPastSendsAsync(AbderaDbContext db)
    {
        var sends = await db.Database.SqlQuery<SentWelcome>($@"
            WITH unlogged AS (
                SELECT st->>'id' AS wamid,
                       '+' || (st->>'recipient_id') AS phone,
                       MIN(e.received_at) AS first_status_at
                FROM whatsapp_webhook_events e
                CROSS JOIN LATERAL jsonb_array_elements(
                    COALESCE(e.payload_json->'entry'->0->'changes'->0->'value'->'statuses', '[]'::jsonb)) st
                WHERE NOT EXISTS (SELECT 1 FROM whatsapp_messages m WHERE m.provider_message_id = st->>'id')
                GROUP BY 1, 2
                HAVING COALESCE(MAX(st->'pricing'->>'category'), 'utility') = 'utility'
            ), evidence AS (
                SELECT g.id AS guardian_id, reset.created_at AS sent_at, u.wamid
                FROM guardians g
                JOIN audit_log reset ON reset.entity_id = g.id AND reset.action = 'guardian.password_reset'
                JOIN unlogged u ON u.phone = g.phone_number
                 AND u.first_status_at BETWEEN reset.created_at AND reset.created_at + INTERVAL '60 seconds'
                WHERE NOT g.welcome_message_pending
                UNION ALL
                SELECT g.id, sent.created_at, NULL
                FROM guardians g
                JOIN audit_log sent ON sent.entity_id = g.id AND sent.action = 'guardian.welcome_message_sent'
            )
            SELECT DISTINCT ON (guardian_id)
                   guardian_id AS ""GuardianId"", sent_at AS ""SentAt"", wamid AS ""ProviderMessageId""
            FROM evidence
            WHERE NOT EXISTS (SELECT 1 FROM notification_jobs j
                               WHERE j.type = 'GuardianWelcome' AND j.reference_id = guardian_id)
            ORDER BY guardian_id, (wamid IS NULL), sent_at")
            .ToListAsync();
        if (sends.Count == 0) return 0;

        var template = await db.MessageTemplates.AsNoTracking()
            .SingleAsync(t => t.Name == WhatsAppTemplateNames.GuardianWelcome);
        var guardianIds = sends.Select(send => send.GuardianId).ToList();
        var guardians = await db.Guardians.AsNoTracking()
            .Where(guardian => guardianIds.Contains(guardian.Id))
            .ToDictionaryAsync(guardian => guardian.Id);

        foreach (var send in sends)
        {
            var guardian = guardians[send.GuardianId];
            var job = NotificationJob.Create(
                NotificationJobType.GuardianWelcome, guardian.PhoneNumber, GuardianWelcomeSender.ReferenceType,
                guardian.Id, send.SentAt, send.SentAt);
            job.RecordDirectSend(guardian.PhoneNumber, error: null, send.SentAt);
            db.NotificationJobs.Add(job);
            db.WhatsAppMessages.Add(WhatsAppMessage.CreateOutbound(
                job.Id, guardian.Id, template.Id,
                template.Render(NotificationMessageBuilder.BuildWelcome(guardian.FirstName).Parameters),
                send.ProviderMessageId, send.SentAt));
        }

        return sends.Count;
    }
}
