using Abdera.Api.Modules.Messaging.Domain;
using Abdera.Api.Modules.Messaging.Features;
using Abdera.Api.Modules.People.Domain;
using Abdera.Api.Shared;
using Microsoft.EntityFrameworkCore;

namespace Abdera.Api.Modules.Messaging.Infrastructure;

// Velinin "WhatsApp bildirimi alsın" onayı (guardians.notification_consent, yeni velide açık - BJ)
// kapalıysa ona hiçbir mesaj gitmez - hatırlatma, bot yanıtı, şifre dahil (giriş kodu hariç, aşağıda).
// Kural tek tek çağıran yerlerde değil burada, gönderimin geçtiği tek noktada zorlanır ki
// yeni bir gönderim yolu eklendiğinde unutulamasın. Numarası hiçbir veliye ait olmayan alıcıya
// da gönderilmez: sistem yalnızca velilere yazar.
//
// Tek istisna (docs/10-decisions.md R2): yeni kaydedilen veliye giden karşılama mesajı
// (welcome_student: panel adresi, şifre içermez). Yalnızca bu şablon ve yalnızca velinin karşılama borcu
// (guardians.welcome_message_pending) açıkken geçer; borcu kapatmak çağıranın işidir
// (Guardians.ResetPasswordAsync). İstisna burada durur ki "onaysız ne gidebilir" sorusunun
// yanıtı tek dosyada kalsın - yeni bir istisna eklemeden önce onay al.
//
// İkinci istisna (docs/10-decisions.md AK, AN, kullanıcı isteği): personel bildirimleri - veli yanıtı,
// ders değişikliği, yoklama sorusu (WhatsAppTemplateNames.StaffTemplates) ve yoklama butonuna
// verilen serbest metin teyit. Yalnızca numara aktif bir öğretmene (künye, yönetici yazar) ya da
// aktif bir yöneticiye (users.phone_number, kendisi yazar) kayıtlıysa geçer.
//
// Üçüncü istisna (docs/10-decisions.md AU, kullanıcı kararı 2026-12-12): velinin giriş ekranında
// kendisinin istediği giriş kodu (guardian_login_otp). Bildirim değil, velinin o an beklediği
// yanıt; rıza kapalı veli de kodla girebilsin diye onaya bakılmaz. Numara yine kayıtlı bir veliye
// ait olmalı; kötüye kullanımı "guardian-otp-request" hız sınırı keser.
public class ConsentGatedWhatsAppClient(IWhatsAppClient inner, AbderaDbContext db, ILogger<ConsentGatedWhatsAppClient> logger)
    : IWhatsAppClient
{
    public const string ConsentDisabledError = "Velinin WhatsApp bildirim onayı kapalı.";

    public async Task<WhatsAppSendResult> SendTemplateAsync(
        string toPhoneNumber,
        string templateName,
        IReadOnlyDictionary<string, string> parameters,
        IReadOnlyList<string>? buttonPayloads = null,
        CancellationToken cancellationToken = default)
    {
        if (WhatsAppTemplateNames.StaffTemplates.Contains(templateName))
        {
            if (!await StaffContacts.IsActiveStaffPhoneAsync(db, toPhoneNumber, cancellationToken)) return Blocked(templateName);
            return await inner.SendTemplateAsync(toPhoneNumber, templateName, parameters, buttonPayloads, cancellationToken);
        }

        var isWelcome = templateName == WhatsAppTemplateNames.GuardianWelcome;
        if (!await HasConsentAsync(toPhoneNumber, isWelcome, cancellationToken)) return Blocked(templateName);
        return await inner.SendTemplateAsync(toPhoneNumber, templateName, parameters, buttonPayloads, cancellationToken);
    }

    public async Task<WhatsAppSendResult> SendAuthenticationCodeAsync(
        string toPhoneNumber, string templateName, string code, CancellationToken cancellationToken = default)
    {
        var isGuardian = await db.Guardians.AsNoTracking().AnyAsync(g => g.PhoneNumber == toPhoneNumber, cancellationToken);
        if (!isGuardian) return Blocked(templateName);
        return await inner.SendAuthenticationCodeAsync(toPhoneNumber, templateName, code, cancellationToken);
    }

    public async Task<WhatsAppSendResult> SendFreeTextAsync(string toPhoneNumber, string body, CancellationToken cancellationToken = default)
    {
        // AN: personelin yoklama butonuna verilen teyit yanıtı. Personel az önce butona bastığı
        // için 24 saatlik pencere açık; alıcı aktif bir öğretmen/yönetici numarası olmalı.
        if (await StaffContacts.IsActiveStaffPhoneAsync(db, toPhoneNumber, cancellationToken))
            return await inner.SendFreeTextAsync(toPhoneNumber, body, cancellationToken);
        if (!await HasConsentAsync(toPhoneNumber, allowPendingWelcome: false, cancellationToken)) return Blocked("free_text");
        return await inner.SendFreeTextAsync(toPhoneNumber, body, cancellationToken);
    }

    private Task<bool> HasConsentAsync(string phoneNumber, bool allowPendingWelcome, CancellationToken cancellationToken) =>
        db.Guardians.AsNoTracking().AnyAsync(
            g => g.PhoneNumber == phoneNumber && (g.NotificationConsent || (allowPendingWelcome && g.WelcomeMessagePending)),
            cancellationToken);

    private WhatsAppSendResult Blocked(string messageKind)
    {
        // Telefon numarası loglanmaz (CLAUDE.md safe logging).
        logger.LogInformation("WhatsApp gönderimi atlandı: bildirim onayı kapalı ({Kind}).", messageKind);
        return new WhatsAppSendResult(false, null, ConsentDisabledError);
    }
}
