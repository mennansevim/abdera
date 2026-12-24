using Abdera.Api.Modules.Messaging.Domain;
using Abdera.Api.Modules.People.Domain;
using Abdera.Api.Shared;
using Microsoft.EntityFrameworkCore;

namespace Abdera.Api.Modules.Messaging.Features;

// Yeni velinin karşılama mesajını hemen gönderir (yönetici sonucu aynı ekranda görür) ve sonucu
// Mesaj Merkezi'nde görünecek satıra yazar (docs/10-decisions.md BK). Teslim/okundu bilgisi
// provider_message_id üzerinden webhook'tan gelir (Notifications.LoadDeliveriesAsync).
// Çağıran SaveChanges'i yapar.
public static class GuardianWelcomeSender
{
    public const string ReferenceType = "guardian";

    public static async Task<WhatsAppSendResult> SendAsync(
        Guardian guardian, AbderaDbContext db, IClock clock, IWhatsAppClient whatsAppClient)
    {
        var job = await db.NotificationJobs.SingleOrDefaultAsync(j =>
            j.Type == NotificationJobType.GuardianWelcome && j.ReferenceType == ReferenceType && j.ReferenceId == guardian.Id);
        // "Yeniden dene" ile kuyruğa alınmış satır tam şu anda gönderiliyor: ikinci mesaj gitmesin.
        if (job is { Status: NotificationJobStatus.Processing })
            return new WhatsAppSendResult(false, null, "mesaj şu anda Mesaj Merkezi'nden gönderiliyor");

        // Gönderimden sonra hata verebilecek bir adım kalmasın: metin önce hazırlanır.
        var message = NotificationMessageBuilder.BuildWelcome(guardian.FirstName);
        var template = await db.MessageTemplates.SingleOrDefaultAsync(t => t.Name == message.TemplateName && t.IsActive);
        var body = template?.Render(message.Parameters);

        var result = template is null
            ? new WhatsAppSendResult(false, null, $"'{message.TemplateName}' şablonu bulunamadı veya aktif değil.")
            : await whatsAppClient.SendTemplateAsync(
                guardian.PhoneNumber, template.Name, template.OrderParameters(message.Parameters, out _));

        var now = clock.UtcNow;
        if (job is null)
        {
            job = NotificationJob.Create(
                NotificationJobType.GuardianWelcome, guardian.PhoneNumber, ReferenceType, guardian.Id, now, now);
            db.NotificationJobs.Add(job);
        }
        job.RecordDirectSend(guardian.PhoneNumber, result.Success ? null : result.Error ?? "Bilinmeyen hata", now);

        if (result.Success)
            db.WhatsAppMessages.Add(WhatsAppMessage.CreateOutbound(
                job.Id, guardian.Id, template!.Id, body!, result.ProviderMessageId, now));

        return result;
    }
}
