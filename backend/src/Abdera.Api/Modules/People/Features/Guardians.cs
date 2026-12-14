using System.Security.Claims;
using System.Text.Json;
using Abdera.Api.Modules.Auth.Domain;
using Abdera.Api.Modules.Messaging.Domain;
using Abdera.Api.Modules.Messaging.Features;
using Abdera.Api.Modules.People.Domain;
using Abdera.Api.Shared;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;

namespace Abdera.Api.Modules.People.Features;

// docs/07-api.md /api/guardians. docs/04-permissions.md: veli bilgisi (telefon, KVKK
// kapsamındaki veri) yalnızca Admin'e açık - öğretmenin veli iletişim bilgisine erişimi yok.
public static class Guardians
{
    public record CreateRequest(string FirstName, string LastName, string PhoneNumber);
    // NotificationConsent: künyedeki "WhatsApp bildirimi alsın" kutusu (varsayılan kapalı).
    // Students.UpdateRequest.SiblingDiscount ile aynı sözleşme: gönderilmezse alana dokunulmaz,
    // Admin değilse yok sayılır - öğretmenin iletişim bilgisi düzenlemesi onayı değiştirmesin.
    public record UpdateRequest(string FirstName, string LastName, string PhoneNumber, bool? NotificationConsent = null);
    public record GuardianResponse(Guid Id, string FirstName, string LastName, string PhoneNumber, bool NotificationConsent);
    public record PhoneLookupResponse(Guid Id, string FirstName, string LastName, string PhoneNumber, List<string> StudentNames);
    // Şifre düz metni yalnızca bu yanıtta bir kez döner (öğretmen TemporaryPassword desenيyle
    // aynı) - admin ekranı gösterebilsin, agent doğrulama için kullanabilsin.
    public record ResetPasswordResponse(Guid Id, string PhoneNumber, string Password, string Message);

    // docs/10-decisions.md AA: "Veli girişleri" ekranı. Şifrenin kendisi listede DEĞİL - yalnızca
    // durumu; düz metin "Şifreyi göster" ile tek veli için, audit'e yazılarak açılır.
    public enum PasswordState
    {
        // Şifre hiç atanmamış: soyad + adın baş harfi (Q1) ile girer.
        Default,
        // Okulun verdiği rastgele 6 haneli şifre (AA1) - yönetici tekrar görebilir.
        Issued,
        // Veli portaldan kendi şifresini belirledi - okul göremez, yalnızca sıfırlayabilir.
        GuardianSet,
        // AA öncesi sıfırlamadan kalan hash (ad soyad deseni ya da daha eski desen). Göster
        // yalnızca ad soyad desenine uyuyorsa çalışır.
        Legacy,
    }

    // AV: şifre durumundan ayrı ikinci eksen - veli portalı/uygulamayı kullanıyor mu.
    public enum AccessStatus
    {
        // Hiç giriş kaydı yok (AV öncesi girişler geriye dönük doldurulamadıysa da burada).
        NeverLoggedIn,
        // Giriş yaptı ve son 30 günde portalı/uygulamayı açtı.
        Active,
        // Giriş yaptı ama 30 gündür görünmedi.
        Dormant,
    }

    // Aktif sayılma penceresi - hesabın tek yeri AccessStatusOf.
    public static readonly TimeSpan ActiveWindow = TimeSpan.FromDays(30);

    public static AccessStatus AccessStatusOf(DateTimeOffset? firstLoginAt, DateTimeOffset? lastSeenAt, DateTimeOffset now) =>
        firstLoginAt is null ? AccessStatus.NeverLoggedIn
        : (lastSeenAt ?? firstLoginAt.Value) >= now - ActiveWindow ? AccessStatus.Active
        : AccessStatus.Dormant;

    public record GuardianLoginResponse(
        Guid Id, string FirstName, string LastName, string PhoneNumber, List<string> StudentNames, PasswordState PasswordState,
        AccessStatus AccessStatus, DateTimeOffset? FirstLoginAt, DateTimeOffset? LastLoginAt, DateTimeOffset? LastSeenAt,
        bool NotificationConsent, DateTimeOffset CreatedAt);
    // Password null: bu şifre okulca görülemiyor (veli belirlemiş ya da eski desen) - sıfırlamak gerekir.
    public record RevealPasswordResponse(Guid Id, string PhoneNumber, string? Password, PasswordState PasswordState);

    // Data Protection amacı - bu anahtarla korunan metin başka bir amaçla açılamaz.
    private const string IssuedPasswordPurpose = "Abdera.People.GuardianIssuedPassword.v1";

    public static void MapGuardians(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/guardians").RequireAuthorization(AuthorizationPolicies.TeacherOrAdmin);

        // Tüm velilerin listesi Admin'de kalır - öğretmenin okul geneli veli rehberine
        // ihtiyacı yok. Oluşturma ve düzenleme öğretmene açıldı (J1): veli olmadan
        // öğrenciye hiçbir WhatsApp bildirimi gitmiyor, bu yüzden öğrenciyi ekleyen
        // kişinin velisini de girebilmesi gerekiyor.
        group.MapGet("", ListAsync).RequireAuthorization(AuthorizationPolicies.AdminOnly);
        group.MapPost("", CreateAsync).RequireAuthorization(AuthorizationPolicies.TeacherOrAdmin);
        // "Bu numara zaten kayıtlı" çakışmasında yöneticinin mevcut veliyi (kardeşin velisi)
        // yeni öğrenciye bağlayabilmesi için. Hangi öğrencinin velisi olduğunu da söylediği
        // için yalnızca Admin'e açık - öğretmen başka öğretmenin öğrencisini öğrenmemeli.
        group.MapGet("/by-phone", LookupByPhoneAsync).RequireAuthorization(AuthorizationPolicies.AdminOnly);
        group.MapPatch("/{guardianId:guid}", UpdateAsync).RequireAuthorization(AuthorizationPolicies.TeacherOrAdmin);
        // Veli şifresi sıfırlama hesap devralmaya yol açabilecek bir yönetim işlemidir.
        // Öğretmen kendi öğrencisinin iletişim bilgisini güncelleyebilir ama oturum
        // bilgisini değiştiremez; bu sınır yalnızca arayüzde değil API'de zorlanır.
        group.MapPost("/{guardianId:guid}/reset-password", ResetPasswordAsync)
            .RequireAuthorization(AuthorizationPolicies.AdminOnly);
        // AA: veli giriş bilgilerini okul yönetir - liste ve "Şifreyi göster" yalnızca Admin.
        group.MapGet("/logins", ListLoginsAsync).RequireAuthorization(AuthorizationPolicies.AdminOnly);
        group.MapPost("/{guardianId:guid}/reveal-password", RevealPasswordAsync)
            .RequireAuthorization(AuthorizationPolicies.AdminOnly);
    }

    private static async Task<IResult> ListLoginsAsync(AbderaDbContext db, IClock clock)
    {
        var guardians = await db.Guardians.AsNoTracking()
            .OrderBy(g => g.FirstName).ThenBy(g => g.LastName)
            .Select(g => new
            {
                g.Id, g.FirstName, g.LastName, g.PhoneNumber,
                HasHash = g.PasswordHash != null,
                HasIssued = g.IssuedPasswordProtected != null,
                g.PasswordSetByGuardian,
                g.FirstLoginAt, g.LastLoginAt, g.LastSeenAt, g.NotificationConsent, g.CreatedAt,
            })
            .ToListAsync();

        var studentNames = (await db.StudentGuardians.AsNoTracking()
                .Join(db.Students, link => link.StudentId, student => student.Id,
                    (link, student) => new { link.GuardianId, student.FirstName, student.LastName })
                .OrderBy(x => x.FirstName).ThenBy(x => x.LastName)
                .ToListAsync())
            .GroupBy(x => x.GuardianId)
            .ToDictionary(group => group.Key, group => group.Select(x => $"{x.FirstName} {x.LastName}").ToList());

        var now = clock.UtcNow;
        return Results.Ok(guardians.Select(g => new GuardianLoginResponse(
            g.Id, g.FirstName, g.LastName, g.PhoneNumber,
            studentNames.GetValueOrDefault(g.Id) ?? [],
            StateOf(g.HasHash, g.HasIssued, g.PasswordSetByGuardian),
            AccessStatusOf(g.FirstLoginAt, g.LastSeenAt, now),
            g.FirstLoginAt, g.LastLoginAt, g.LastSeenAt, g.NotificationConsent, g.CreatedAt)).ToList());
    }

    private static PasswordState StateOf(bool hasHash, bool hasIssued, bool setByGuardian) =>
        !hasHash ? PasswordState.Default
        : setByGuardian ? PasswordState.GuardianSet
        : hasIssued ? PasswordState.Issued
        : PasswordState.Legacy;

    // Yöneticinin "Şifreyi göster"i. Kim hangi velinin şifresini ne zaman gördü audit'e düşer
    // (hesaba erişim sağlayan bilgi); şifrenin kendisi audit'e yazılmaz.
    private static async Task<IResult> RevealPasswordAsync(
        Guid guardianId, ClaimsPrincipal principal, AbderaDbContext db, IClock clock,
        IPasswordHasher<Guardian> passwordHasher, IDataProtectionProvider dataProtection,
        ILogger<Program> logger)
    {
        var guardian = await db.Guardians.AsNoTracking().SingleOrDefaultAsync(g => g.Id == guardianId)
            ?? throw new NotFoundException("Veli bulunamadı.");

        var state = StateOf(guardian.PasswordHash is not null, guardian.IssuedPasswordProtected is not null, guardian.PasswordSetByGuardian);
        string? password = null;
        switch (state)
        {
            case PasswordState.Default:
                password = GuardianPasswordGenerator.Generate(guardian.FirstName, guardian.LastName);
                break;
            case PasswordState.Issued:
                try
                {
                    password = dataProtection.CreateProtector(IssuedPasswordPurpose).Unprotect(guardian.IssuedPasswordProtected!);
                }
                catch (System.Security.Cryptography.CryptographicException)
                {
                    // Anahtar halkası kaybolduysa (yedekten dönüş vb.) şifre açılamaz; yönetici sıfırlar.
                    logger.LogWarning("Veli şifresinin saklı kopyası çözülemedi; sıfırlama gerekiyor.");
                }
                break;
            case PasswordState.Legacy:
                // AA öncesi sıfırlama ad soyad desenini hash'lemişti; uyuyorsa gösterilebilir.
                var candidate = GuardianPasswordGenerator.Generate(guardian.FirstName, guardian.LastName);
                if (passwordHasher.VerifyHashedPassword(guardian, guardian.PasswordHash!, candidate) != PasswordVerificationResult.Failed)
                    password = candidate;
                break;
        }

        if (password is not null)
        {
            db.AuditLogs.Add(AuditLog.Record(
                AuthContext.GetUserId(principal), "guardian.password_viewed", nameof(Guardian), guardian.Id, clock.UtcNow));
            await db.SaveChangesAsync();
        }

        return Results.Ok(new RevealPasswordResponse(guardian.Id, guardian.PhoneNumber, password, state));
    }

    private static async Task<IResult> ListAsync(AbderaDbContext db)
    {
        var guardians = await db.Guardians
            .OrderBy(g => g.LastName).ThenBy(g => g.FirstName)
            .Select(g => new GuardianResponse(g.Id, g.FirstName, g.LastName, g.PhoneNumber, g.NotificationConsent))
            .ToListAsync();

        return Results.Ok(guardians);
    }

    private static async Task<IResult> CreateAsync(CreateRequest request, AbderaDbContext db, IClock clock)
    {
        var normalizedPhone = PhoneNumberNormalizer.Normalize(request.PhoneNumber);
        var existing = await db.Guardians.SingleOrDefaultAsync(g => g.PhoneNumber == normalizedPhone);
        if (existing is not null)
        {
            if (await db.StudentGuardians.AnyAsync(link => link.GuardianId == existing.Id))
            {
                throw new ConflictException("Bu telefon numarasıyla kayıtlı bir veli zaten var.");
            }

            // Hiçbir öğrenciye bağlı olmayan veli: öğrencisi silinmiş (eski silme akışı veliyi
            // bırakıyordu) ya da bağlanmadan yarım kalmış bir kayıt. Aynı numara aynı kişidir;
            // yeni bir satır açılamayacağı (UNIQUE phone_number) için bu kayıt yeniden kullanılır.
            existing.Update(request.FirstName, request.LastName, request.PhoneNumber, clock.UtcNow);
            await db.SaveChangesAsync();
            return Results.Ok(ToResponse(existing));
        }

        var guardian = Guardian.Create(request.FirstName, request.LastName, request.PhoneNumber, clock.UtcNow);
        db.Guardians.Add(guardian);
        await db.SaveChangesAsync();

        return Results.Created($"/api/guardians/{guardian.Id}", ToResponse(guardian));
    }

    private static async Task<IResult> LookupByPhoneAsync(string phone, AbderaDbContext db)
    {
        string normalizedPhone;
        try
        {
            normalizedPhone = PhoneNumberNormalizer.Normalize(phone);
        }
        catch (ArgumentException)
        {
            throw new NotFoundException("Bu numarayla kayıtlı veli yok.");
        }

        var guardian = await db.Guardians.AsNoTracking().SingleOrDefaultAsync(g => g.PhoneNumber == normalizedPhone)
            ?? throw new NotFoundException("Bu numarayla kayıtlı veli yok.");

        var studentNames = await db.StudentGuardians
            .Where(link => link.GuardianId == guardian.Id)
            .Join(db.Students, link => link.StudentId, student => student.Id, (link, student) => new { student.FirstName, student.LastName })
            .OrderBy(x => x.FirstName).ThenBy(x => x.LastName)
            .Select(x => x.FirstName + " " + x.LastName)
            .ToListAsync();

        return Results.Ok(new PhoneLookupResponse(guardian.Id, guardian.FirstName, guardian.LastName, guardian.PhoneNumber, studentNames));
    }

    private static GuardianResponse ToResponse(Guardian guardian) =>
        new(guardian.Id, guardian.FirstName, guardian.LastName, guardian.PhoneNumber, guardian.NotificationConsent);

    private static async Task<IResult> UpdateAsync(
        Guid guardianId, UpdateRequest request, ClaimsPrincipal principal, AbderaDbContext db, IClock clock,
        INotificationScheduler scheduler)
    {
        // Öğretmen yalnızca kendi öğrencisine bağlı veliyi düzenleyebilir (J1).
        await PeopleAuthorization.EnsureGuardianAccessAsync(guardianId, principal, db);

        var guardian = await db.Guardians.SingleOrDefaultAsync(g => g.Id == guardianId)
            ?? throw new NotFoundException("Veli bulunamadı.");

        var normalizedPhone = PhoneNumberNormalizer.Normalize(request.PhoneNumber);
        if (normalizedPhone != guardian.PhoneNumber && await db.Guardians.AnyAsync(g => g.PhoneNumber == normalizedPhone))
        {
            throw new ConflictException("Bu telefon numarasıyla kayıtlı başka bir veli var.");
        }

        var previousPhone = guardian.PhoneNumber;
        guardian.Update(request.FirstName, request.LastName, request.PhoneNumber, clock.UtcNow);

        if (request.NotificationConsent is { } consent && consent != guardian.NotificationConsent &&
            AuthContext.IsAdmin(principal))
        {
            var now = clock.UtcNow;
            guardian.SetNotificationConsent(consent, now);
            if (consent)
            {
                await scheduler.ScheduleUpcomingLessonRemindersAsync(guardian.Id);
            }
            else
            {
                // Bekleyen job'lar eski numaraya kurulmuş olabilir (numara aynı istekte değiştiyse).
                await scheduler.CancelPendingForRecipientAsync(previousPhone);
                await scheduler.CancelPendingForRecipientAsync(guardian.PhoneNumber);
            }

            // CLAUDE.md: rıza (consent) değiştiren her use-case audit_log'a yazar.
            db.AuditLogs.Add(AuditLog.Record(
                AuthContext.GetUserId(principal), "guardian.notification_consent_changed", nameof(Guardian), guardian.Id, now,
                beforeJson: JsonSerializer.Serialize(new { notificationConsent = !consent }),
                afterJson: JsonSerializer.Serialize(new { notificationConsent = consent })));
        }

        await db.SaveChangesAsync();

        return Results.Ok(ToResponse(guardian));
    }

    // Okul veliye yeni bir giriş şifresi verir (docs/10-decisions.md AA1): rastgele 6 haneli
    // sayı. Kayıt ekranı, öğrenci künyesi ve "Veli girişleri" ekranı hep bu ucu kullanır.
    // Hash girişte, Data Protection ile şifrelenmiş kopya yöneticinin "Şifreyi göster"i
    // içindir. Düz metin yalnızca bu yanıtta döner - loglanmaz, audit'e yazılmaz.
    //
    // R2: yeni veliye panel adresini ileten karşılama mesajı (welcome_student) onay kapalıyken
    // de BİR KEZ gider; istisnayı ConsentGatedWhatsAppClient uygular, burada borç kapatılır ve
    // onaysız gönderim audit_log'a yazılır.
    //
    // Şifrenin kendisi WhatsApp'tan GİTMEZ (kullanıcı kararı, R2): Meta şifre içeren şablonu
    // yalnızca "Kimlik Doğrulama" kategorisinde kabul ediyor ve o şablon açılmayacak. Karşılama
    // metni "şifrenizi okul yönetiminden öğrenebilirsiniz" der; yönetici şifreyi bu yanıttan
    // görüp iletir.
    private static async Task<IResult> ResetPasswordAsync(
        Guid guardianId, ClaimsPrincipal principal, AbderaDbContext db, IClock clock,
        IPasswordHasher<Guardian> passwordHasher, IDataProtectionProvider dataProtection,
        IWhatsAppClient whatsAppClient)
    {
        var guardian = await db.Guardians.SingleOrDefaultAsync(g => g.Id == guardianId)
            ?? throw new NotFoundException("Veli bulunamadı.");

        var password = OtpGenerator.Generate();
        guardian.IssuePassword(
            passwordHasher.HashPassword(guardian, password),
            dataProtection.CreateProtector(IssuedPasswordPurpose).Protect(password),
            clock.UtcNow);
        db.AuditLogs.Add(AuditLog.Record(
            AuthContext.GetUserId(principal), "guardian.password_reset", nameof(Guardian), guardian.Id, clock.UtcNow));
        await db.SaveChangesAsync();

        WhatsAppSendResult? welcomeResult = null;
        if (guardian.WelcomeMessagePending)
        {
            welcomeResult = await whatsAppClient.SendTemplateAsync(
                guardian.PhoneNumber, WhatsAppTemplateNames.GuardianWelcome,
                new Dictionary<string, string> { ["guardian_name"] = guardian.FirstName });
        }

        if (welcomeResult is { Success: true })
        {
            var now = clock.UtcNow;
            guardian.MarkWelcomeMessageDelivered(now);
            if (!guardian.NotificationConsent)
            {
                db.AuditLogs.Add(AuditLog.Record(
                    AuthContext.GetUserId(principal), "guardian.welcome_message_sent", nameof(Guardian), guardian.Id, now,
                    afterJson: JsonSerializer.Serialize(new { notificationConsent = false, template = WhatsAppTemplateNames.GuardianWelcome })));
            }
            await db.SaveChangesAsync();
        }

        // Gitmeyen bir şey için "gönderildi" deme - yönetici eksik kalanı bu yanıttan görüp
        // veliye kendisi iletir.
        var parts = new List<string> { "Şifre üretildi." };
        if (welcomeResult is not null)
        {
            parts.Add(welcomeResult.Success
                ? "Karşılama mesajı WhatsApp'tan gönderildi."
                : $"Karşılama mesajı WhatsApp'tan gönderilemedi ({welcomeResult.Error}).");
        }
        parts.Add("Şifre WhatsApp'tan gönderilmez; veliye kendin ilet.");

        return Results.Ok(new ResetPasswordResponse(guardian.Id, guardian.PhoneNumber, password, string.Join(" ", parts)));
    }
}
