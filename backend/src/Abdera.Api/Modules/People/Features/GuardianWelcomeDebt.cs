using System.Text.Json;
using Abdera.Api.Modules.Auth.Domain;
using Abdera.Api.Modules.Messaging.Domain;
using Abdera.Api.Modules.People.Domain;
using Abdera.Api.Shared;

namespace Abdera.Api.Modules.People.Features;

// Karşılama mesajı gidince velinin borcunu kapatmanın tek yeri (docs/10-decisions.md R2, BK): hem
// şifre üretimi hem Mesaj Merkezi'nden yeniden deneme buradan geçer. Çağıran SaveChanges'i yapar.
public static class GuardianWelcomeDebt
{
    public static void Close(AbderaDbContext db, Guardian guardian, Guid? actorUserId, DateTimeOffset now)
    {
        guardian.MarkWelcomeMessageDelivered(now);
        if (guardian.NotificationConsent) return;

        db.AuditLogs.Add(AuditLog.Record(
            actorUserId, "guardian.welcome_message_sent", nameof(Guardian), guardian.Id, now,
            afterJson: JsonSerializer.Serialize(new { notificationConsent = false, template = WhatsAppTemplateNames.GuardianWelcome })));
    }
}
