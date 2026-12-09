using Abdera.Api.Modules.Messaging.Domain;

namespace Abdera.Api.Modules.Messaging.Infrastructure;

// Mesaj Merkezi > Şablonlar'daki "Test mesajı gönder"in gönderim yolu. Sağlayıcı istemcisini
// ConsentGatedWhatsAppClient'ın ARKASINDAN çağırır: test numarası bir veliye ait değildir, onay
// kapısı onu zaten engellerdi. Kapıyı gevşetmek yerine istisna yalnızca burada durur: yalnızca
// katalogdaki şablonlar, örnek değerlerle, gerçek bir kaydı işaret etmeyen deneme düğmeleriyle
// (WhatsAppTestButtonPayload) ve yalnızca Admin uç noktasından (TestMessage). TestMessage bildirimi
// kapalı velinin numarasını reddeder: opt-out (A8) denemeyle de delinmez.
public class WhatsAppTestSender(IWhatsAppClient provider)
{
    public Task<WhatsAppSendResult> SendAsync(
        string toPhoneNumber, string templateName, IReadOnlyDictionary<string, string> parameters, int buttonCount,
        CancellationToken cancellationToken = default) =>
        provider.SendTemplateAsync(
            toPhoneNumber,
            templateName,
            parameters,
            buttonPayloads: buttonCount > 0 ? Enumerable.Repeat(WhatsAppTestButtonPayload.Value, buttonCount).ToList() : null,
            cancellationToken);
}
