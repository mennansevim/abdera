using Abdera.Api.Shared;

namespace Abdera.Api.Modules.People.Domain;

// docs/03-erd.md - People > guardians. conversation_window_expires_at (A7) ve
// notification_consent (A8) Messaging modülünün ihtiyaç duyduğu alanlar - veli için ayrı bir
// `users` satırı hâlâ yok (docs/10-decisions.md B4), bu bilgiler burada, People'da tutulur.
// Karar F reversal: veli artık telefon + WhatsApp OTP ile oturum açabiliyor (bkz.
// Modules/People/Features/GuardianAuth.cs) ama bu Guardian.Id üzerinden kurulur, `users`
// tablosuna hiç dokunmaz.
public class Guardian
{
    // GuardianConfiguration.cs'teki HasMaxLength(100) ile birebir - bkz. Student.cs'teki
    // aynı gerekçe (yakalanmayan DbUpdateException/500 canlı QA turunda bulundu).
    private const int MaxNameLength = 100;

    public Guid Id { get; private set; }
    public string FirstName { get; private set; } = null!;
    public string LastName { get; private set; } = null!;
    public string PhoneNumber { get; private set; } = null!;
    public bool WhatsappEnabled { get; private set; } = true;
    // Yeni veli AÇIK doğar (docs/10-decisions.md BJ). Yönetici künyedeki "WhatsApp bildirimi alsın"
    // kutusundan, veli "dur" yazarak kapatır; kapalıyken mesaj gitmez (ConsentGatedWhatsAppClient).
    // Kolonun DB varsayılanı bilerek false: uygulama dışından eklenen satıra mesaj gitmesin.
    public bool NotificationConsent { get; private set; }
    public DateTimeOffset ConsentUpdatedAt { get; private set; }
    // R2: yeni veliye panel adresini ileten TEK karşılama mesajı; onay bu arada kapatılmışsa da gider.
    // Yeni veli bu borçla doğar; mesaj başarıyla gönderilince kapanır ve bir daha açılmaz.
    // Migration öncesi veliler false'tur - onlara onaysız hiçbir mesaj gitmez (R1 sürer).
    public bool WelcomeMessagePending { get; private set; }
    public DateTimeOffset? ConversationWindowExpiresAt { get; private set; }
    // Cookie oturumu doğrulanırken (Program.cs OnValidatePrincipal) karşılaştırılır -
    // bkz. User.cs'teki aynı gerekçe (logout eski cookie'yi sunucuda geçersiz kılar).
    public Guid SecurityStamp { get; private set; }
    // Karar F (ikinci) reversal: veli artık telefon + ŞİFRE ile giriş yapabiliyor
    // (docs/13-toplu-kurulum-ve-fix-list.md). Nullable - şifresi henüz üretilmemiş veli
    // yalnızca WhatsApp koduyla girer. Hash IPasswordHasher<Guardian> ile üretilir (OTP kod hash'iyle
    // aynı altyapı), `users` tablosuna hâlâ dokunulmaz.
    public string? PasswordHash { get; private set; }
    // docs/10-decisions.md AA1: okulun verdiği şifre (rastgele 6 hane) yöneticinin tekrar
    // görebilmesi için Data Protection ile şifrelenmiş olarak da tutulur - düz metin hiçbir
    // kolonda durmaz. Veli kendi şifresini belirleyince silinir; o şifreyi okul göremez.
    public string? IssuedPasswordProtected { get; private set; }
    // Veli portaldan kendi şifresini belirledi mi. Okul yeni şifre verince false'a döner.
    public bool PasswordSetByGuardian { get; private set; }
    // docs/10-decisions.md AX: yalnızca okulun verdiği rastgele şifre ya da velinin kendi belirlediği
    // şifre geçer. Bu ikisi dışında kalan eski hash'ler ad soyaddan türüyordu, tahmin edilebilir.
    public bool HasUsablePassword => PasswordHash is not null && (PasswordSetByGuardian || IssuedPasswordProtected is not null);
    // docs/10-decisions.md AV: "Veli girişleri" ekranı velinin portalı/uygulamayı kullanıp
    // kullanmadığını gösterir. İlk giriş veliyi "Aktif" yapar. Oturum 30 gün kalıcı olduğundan
    // son giriş tek başına kullanımı göstermez; son görülme portal/uygulama açılışında
    // (/api/guardian/me) en fazla 15 dakikada bir yazılır.
    public DateTimeOffset? FirstLoginAt { get; private set; }
    public DateTimeOffset? LastLoginAt { get; private set; }
    public DateTimeOffset? LastSeenAt { get; private set; }
    public DateTimeOffset CreatedAt { get; private set; }
    public DateTimeOffset UpdatedAt { get; private set; }

    private Guardian() { }

    public static Guardian Create(string firstName, string lastName, string rawPhoneNumber, DateTimeOffset now)
    {
        ValidateNames(firstName, lastName);

        return new Guardian
        {
            Id = Guid.NewGuid(),
            FirstName = firstName.Trim(),
            LastName = lastName.Trim(),
            PhoneNumber = PhoneNumberNormalizer.Normalize(rawPhoneNumber),
            WhatsappEnabled = true,
            NotificationConsent = true,
            ConsentUpdatedAt = now,
            WelcomeMessagePending = true,
            SecurityStamp = Guid.NewGuid(),
            CreatedAt = now,
            UpdatedAt = now,
        };
    }

    // Şifre ya da WhatsApp koduyla gerçek bir giriş. Şifre değişikliğinin oturumu yenilemesi
    // giriş sayılmaz - bu yüzden SignInGuardianAsync'te değil, giriş uçlarında çağrılır.
    // updated_at'e dokunulmaz: künye değişmedi, yalnızca kullanım izi.
    public void RecordLogin(DateTimeOffset now)
    {
        FirstLoginAt ??= now;
        LastLoginAt = now;
        LastSeenAt = now;
    }

    // Logout - oturumu şifre değişmeden sunucu tarafında geçersiz kılar.
    public void InvalidateSessions(DateTimeOffset now)
    {
        SecurityStamp = Guid.NewGuid();
        UpdatedAt = now;
    }

    // Veli kendi şifresini belirler (portal). Yeni şifreyle birlikte güvenlik damgası tazelenir
    // ki eski cookie oturumları sunucu tarafında düşsün (User.SetPassword ile aynı ruh).
    // Okulun verdiği şifrenin saklı kopyası silinir: velinin kendi şifresini okul göremez.
    public void SetPassword(string passwordHash, DateTimeOffset now)
    {
        ApplyPasswordHash(passwordHash, now);
        IssuedPasswordProtected = null;
        PasswordSetByGuardian = true;
    }

    // Okul (yönetici) yeni şifre verir - AA1. Şifrelenmiş kopya yöneticinin "Şifreyi göster"i için.
    public void IssuePassword(string passwordHash, string protectedPassword, DateTimeOffset now)
    {
        if (string.IsNullOrWhiteSpace(protectedPassword))
            throw new ArgumentException("Şifrelenmiş şifre boş olamaz.", nameof(protectedPassword));

        ApplyPasswordHash(passwordHash, now);
        IssuedPasswordProtected = protectedPassword;
        PasswordSetByGuardian = false;
    }

    private void ApplyPasswordHash(string passwordHash, DateTimeOffset now)
    {
        if (string.IsNullOrWhiteSpace(passwordHash))
            throw new ArgumentException("Şifre hash'i boş olamaz.", nameof(passwordHash));

        PasswordHash = passwordHash;
        SecurityStamp = Guid.NewGuid();
        UpdatedAt = now;
    }

    public void Update(string firstName, string lastName, string rawPhoneNumber, DateTimeOffset now)
    {
        ValidateNames(firstName, lastName);

        FirstName = firstName.Trim();
        LastName = lastName.Trim();
        PhoneNumber = PhoneNumberNormalizer.Normalize(rawPhoneNumber);
        UpdatedAt = now;
    }

    private static void ValidateNames(string firstName, string lastName)
    {
        if (string.IsNullOrWhiteSpace(firstName)) throw new ArgumentException("Ad boş olamaz.", nameof(firstName));
        if (string.IsNullOrWhiteSpace(lastName)) throw new ArgumentException("Soyad boş olamaz.", nameof(lastName));
        if (firstName.Trim().Length > MaxNameLength) throw new ArgumentException($"Ad en fazla {MaxNameLength} karakter olabilir.", nameof(firstName));
        if (lastName.Trim().Length > MaxNameLength) throw new ArgumentException($"Soyad en fazla {MaxNameLength} karakter olabilir.", nameof(lastName));
    }

    // docs/06-whatsapp.md A8 - "dur/iptal/stop" akışı ve yöneticinin künyedeki onay kutusu.
    public void SetNotificationConsent(bool consent, DateTimeOffset now)
    {
        NotificationConsent = consent;
        ConsentUpdatedAt = now;
        UpdatedAt = now;
    }

    // Karşılama mesajı sağlayıcıya teslim edildi - onaysız gönderim hakkı bir kez kullanılır.
    public void MarkWelcomeMessageDelivered(DateTimeOffset now)
    {
        WelcomeMessagePending = false;
        UpdatedAt = now;
    }

    // docs/06-whatsapp.md A7 - her gelen mesajda +24 saat tazelenir.
    public void RefreshConversationWindow(DateTimeOffset now)
    {
        ConversationWindowExpiresAt = now.AddHours(24);
        UpdatedAt = now;
    }
}
