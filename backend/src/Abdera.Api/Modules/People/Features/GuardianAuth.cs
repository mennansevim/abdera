using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using Abdera.Api.Modules.Auth.Domain;
using Abdera.Api.Modules.Messaging.Domain;
using Abdera.Api.Modules.People.Domain;
using Abdera.Api.Shared;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;

namespace Abdera.Api.Modules.People.Features;

// Her veli giriş adımının ayrı hız sınırı kovası (docs/10-decisions.md AU6); limit değerleri ortak.
public static class GuardianRateLimits
{
    public const string Login = "guardian-login";
    public const string OtpRequest = "guardian-otp-request";
    public const string OtpVerify = "guardian-otp-verify";
    public const string ChangePassword = "guardian-change-password";
    public static readonly string[] All = [Login, OtpRequest, OtpVerify, ChangePassword];
}

// docs/10-decisions.md Karar F reversal: veli artık telefon numarası + WhatsApp OTP ile giriş
// yapabiliyor (yalnızca kendi RSVP'sini/takvimini görmek için, bkz. GuardianPortal.cs). Bu,
// Auth/Features/Login.cs'teki e-posta/şifre modelinden tamamen ayrı bir akış - `users`
// tablosunda hiçbir zaman bir Guardian satırı olmaz, oturum doğrudan Guardian.Id + Role=Guardian
// claim'iyle kurulur (bkz. UserRole.cs).
public static class GuardianAuth
{
    public record RequestOtpRequest(string PhoneNumber);
    // DebugCode yalnızca Development ortamında doldurulur - gerçek bir Meta WABA hesabı olmadan
    // uçtan uca test edilebilsin diye (DevWhatsAppSimulator'daki dev-only kısayolla aynı ruh).
    public record RequestOtpResponse(string Message, string? DebugCode);
    public record VerifyOtpRequest(string PhoneNumber, string Code);
    public record VerifyOtpResponse(Guid Id, string FirstName, string LastName);
    // UsesDefaultPassword: veli hâlâ ad soyaddan türeyen varsayılan şifreyle giriyor mu
    // (docs/10-decisions.md Q1) - portal bu durumda şifre değiştirme hatırlatması gösterir.
    // CanSetPasswordWithCode: veli az önce WhatsApp koduyla girdi (AU5); mevcut şifreyi bilmeden
    // kendi şifresini belirleyebilir. Portal bu durumda şifre belirleme ekranını açar.
    public record GuardianMeResponse(Guid Id, string FirstName, string LastName, string PhoneNumber, bool UsesDefaultPassword, bool CanSetPasswordWithCode);
    // CurrentPassword kodla girişten sonraki şifre belirlemede (AU5) boş gelir.
    public record ChangePasswordRequest(string? CurrentPassword, string NewPassword);
    // Karar F (ikinci) reversal: telefon + şifre ile giriş (docs/13-...). Yanıt gövdesi OTP
    // doğrulamasıyla aynı (VerifyOtpResponse) - frontend tek bir başarı şeklini işler.
    public record LoginRequest(string PhoneNumber, string Password);

    private const string OtpTemplateName = "guardian_login_otp";
    private const string GenericFailureDetail = "Telefon numarası veya şifre hatalı.";
    private const string DebugPhoneNumber = "+905550000001";
    // AU5: WhatsApp koduyla açılan oturumun işareti (unix saniye). Bu süre içinde veli mevcut şifreyi
    // sormadan yeni şifre belirler - kodu alabilmek telefonun sahibi olmanın kanıtı.
    public const string CodeLoginClaimType = "abdera:guardian_code_login_at";
    private static readonly TimeSpan CodeLoginPasswordWindow = TimeSpan.FromMinutes(15);

    // SEC-4 (Login.cs) ile aynı ruh: kayıtsız bir numarada da eş zamanlı bir maliyet oluşturup
    // yanıt süresinin kayıtlı/kayıtsız numara arasında bir numaralandırma kanalı açmasını önler.
    private static readonly Guardian DummyGuardian = Guardian.Create("Dummy", "Guardian", "+905551234567", DateTimeOffset.UnixEpoch);
    // Şifresiz/kayıtsız velide de bir VerifyHashedPassword maliyeti oluşturmak için önceden
    // hesaplanmış bir dummy hash (Login.cs'teki DummyPasswordHash ile aynı desen).
    private static readonly string DummyPasswordHash =
        new PasswordHasher<Guardian>().HashPassword(DummyGuardian, "dummy-password-for-timing-safety-only");

    public static void MapGuardianAuth(this IEndpointRouteBuilder app)
    {
        app.MapPost("/api/guardian/login", LoginAsync).AllowAnonymous().RequireRateLimiting(GuardianRateLimits.Login);
        app.MapPost("/api/guardian/otp/request", RequestOtpAsync).AllowAnonymous().RequireRateLimiting(GuardianRateLimits.OtpRequest);
        app.MapPost("/api/guardian/otp/verify", VerifyOtpAsync).AllowAnonymous().RequireRateLimiting(GuardianRateLimits.OtpVerify);
        app.MapGet("/api/guardian/me", MeAsync).RequireAuthorization(AuthorizationPolicies.GuardianOnly);
        app.MapPost("/api/guardian/change-password", ChangePasswordAsync)
            .RequireAuthorization(AuthorizationPolicies.GuardianOnly)
            .RequireRateLimiting(GuardianRateLimits.ChangePassword);
        app.MapPost("/api/guardian/logout", GuardianLogoutAsync)
            .AllowAnonymous();

        // Development'ta ve açıkça Demo:Enabled olarak işaretlenmiş staging yayınında
        // gerçek WhatsApp/OTP gerektirmeden örnek veli portalı açılabilir.
        var environment = app.ServiceProvider.GetRequiredService<IHostEnvironment>();
        var configuration = app.ServiceProvider.GetRequiredService<IConfiguration>();
        if (environment.IsDevelopment() ||
            (environment.IsStaging() && configuration.GetValue<bool>("Demo:Enabled")))
        {
            app.MapPost("/api/guardian/debug-login", DebugLoginAsync).AllowAnonymous();
        }
    }

    private static async Task<IResult> LoginAsync(
        LoginRequest request, AbderaDbContext db, IClock clock,
        IPasswordHasher<Guardian> passwordHasher, HttpContext httpContext)
    {
        string normalizedPhone;
        try
        {
            normalizedPhone = PhoneNumberNormalizer.Normalize(request.PhoneNumber);
        }
        catch (ArgumentException)
        {
            // Zamanlama güvenliği: geçersiz numarada da bir doğrulama maliyeti oluştur.
            passwordHasher.VerifyHashedPassword(DummyGuardian, DummyPasswordHash, request.Password ?? "");
            return Results.Problem(statusCode: 401, title: "Giriş başarısız", detail: GenericFailureDetail);
        }

        var guardian = await db.Guardians.SingleOrDefaultAsync(g => g.PhoneNumber == normalizedPhone);
        if (guardian is null)
        {
            passwordHasher.VerifyHashedPassword(DummyGuardian, DummyPasswordHash, request.Password ?? "");
            return Results.Problem(statusCode: 401, title: "Giriş başarısız", detail: GenericFailureDetail);
        }

        if (!PasswordMatches(guardian, request.Password, passwordHasher))
        {
            return Results.Problem(statusCode: 401, title: "Giriş başarısız", detail: GenericFailureDetail);
        }

        guardian.RecordLogin(clock.UtcNow);
        await db.SaveChangesAsync();
        await SignInGuardianAsync(guardian, httpContext);
        return Results.Ok(new VerifyOtpResponse(guardian.Id, guardian.FirstName, guardian.LastName));
    }

    private static async Task<IResult> RequestOtpAsync(
        RequestOtpRequest request, AbderaDbContext db, IClock clock, IHostEnvironment env,
        IPasswordHasher<Guardian> passwordHasher, IWhatsAppClient whatsAppClient)
    {
        string normalizedPhone;
        try
        {
            normalizedPhone = PhoneNumberNormalizer.Normalize(request.PhoneNumber);
        }
        catch (ArgumentException ex)
        {
            throw new ValidationFailedException(new Dictionary<string, string[]> { ["phoneNumber"] = [ex.Message] });
        }

        var guardian = await db.Guardians.SingleOrDefaultAsync(g => g.PhoneNumber == normalizedPhone);
        string? debugCode = null;

        if (guardian is not null)
        {
            var code = OtpGenerator.Generate();
            var hash = passwordHasher.HashPassword(guardian, code);
            db.GuardianLoginCodes.Add(GuardianLoginCode.Create(guardian.Id, hash, clock.UtcNow));
            await db.SaveChangesAsync();

            await whatsAppClient.SendAuthenticationCodeAsync(guardian.PhoneNumber, OtpTemplateName, code);

            if (env.IsDevelopment())
            {
                debugCode = code;
            }
        }
        else
        {
            passwordHasher.HashPassword(DummyGuardian, "dummy-otp-for-timing-safety-only");
        }

        return Results.Ok(new RequestOtpResponse("Telefon numaran kayıtlıysa birazdan WhatsApp'tan bir kod alacaksın.", debugCode));
    }

    private static async Task<IResult> VerifyOtpAsync(
        VerifyOtpRequest request, AbderaDbContext db, IClock clock,
        IPasswordHasher<Guardian> passwordHasher, HttpContext httpContext)
    {
        string normalizedPhone;
        try
        {
            normalizedPhone = PhoneNumberNormalizer.Normalize(request.PhoneNumber);
        }
        catch (ArgumentException)
        {
            return Results.Problem(statusCode: 401, title: "Giriş başarısız", detail: GenericFailureDetail);
        }

        var guardian = await db.Guardians.SingleOrDefaultAsync(g => g.PhoneNumber == normalizedPhone);
        if (guardian is null)
        {
            passwordHasher.VerifyHashedPassword(
                DummyGuardian, passwordHasher.HashPassword(DummyGuardian, "dummy"), request.Code);
            return Results.Problem(statusCode: 401, title: "Giriş başarısız", detail: GenericFailureDetail);
        }

        var candidate = await db.GuardianLoginCodes
            .Where(c => c.GuardianId == guardian.Id)
            .OrderByDescending(c => c.CreatedAt)
            .FirstOrDefaultAsync();

        if (candidate is null || !candidate.IsUsable(clock.UtcNow))
        {
            return Results.Problem(statusCode: 401, title: "Giriş başarısız", detail: "Kod geçersiz veya süresi dolmuş, yeni bir kod iste.");
        }

        var verifyResult = passwordHasher.VerifyHashedPassword(guardian, candidate.CodeHash, request.Code);
        if (verifyResult == PasswordVerificationResult.Failed)
        {
            candidate.RegisterFailedAttempt(clock.UtcNow);
            await db.SaveChangesAsync();
            return Results.Problem(statusCode: 401, title: "Giriş başarısız", detail: "Kod geçersiz veya süresi dolmuş, yeni bir kod iste.");
        }

        candidate.MarkConsumed(clock.UtcNow);
        guardian.RecordLogin(clock.UtcNow);
        await db.SaveChangesAsync();

        await SignInGuardianAsync(guardian, httpContext, codeLoginAt: clock.UtcNow);

        return Results.Ok(new VerifyOtpResponse(guardian.Id, guardian.FirstName, guardian.LastName));
    }

    private static async Task<IResult> DebugLoginAsync(AbderaDbContext db, IClock clock, HttpContext httpContext)
    {
        var guardian = await db.Guardians.SingleOrDefaultAsync(item => item.PhoneNumber == DebugPhoneNumber);
        if (guardian is null)
        {
            guardian = Guardian.Create("Demo", "Veli", DebugPhoneNumber, clock.UtcNow);
            db.Guardians.Add(guardian);
            await db.SaveChangesAsync();
        }

        await SignInGuardianAsync(guardian, httpContext);
        return Results.Ok(new VerifyOtpResponse(guardian.Id, guardian.FirstName, guardian.LastName));
    }

    // Veli çıkışında tarayıcı cookie'sini bekletmeden sil. Genel /api/auth/logout
    // personel hesaplarında güvenlik damgasını da yeniler; veli portalında ise bu hızlı
    // uç kullanıcıyı veritabanı yazma beklemesine sokmadan çıkarır.
    // SignOutAsync yalnızca istemciden çerezi silmesini ister; imzalı ticket kendiliğinden geçersiz
    // olmaz. Personel çıkışı (Auth/Features/Logout.cs) bu yüzden SecurityStamp'i yeniliyordu, veli
    // çıkışı yenilemiyordu: iOS uygulaması silme yanıtını uygulamayınca eski çerez yeniden açılışta
    // oturumu geri getiriyordu. Damga yenilenince OnValidatePrincipal o çerezi reddeder.
    private static async Task GuardianLogoutAsync(HttpContext httpContext, AbderaDbContext db, IClock clock)
    {
        var principal = httpContext.User;
        if (principal.FindFirstValue(ClaimTypes.Role) == UserRole.Guardian.ToString() &&
            Guid.TryParse(principal.FindFirstValue(ClaimTypes.NameIdentifier), out var id))
        {
            var guardian = await db.Guardians.SingleOrDefaultAsync(g => g.Id == id);
            if (guardian is not null)
            {
                guardian.InvalidateSessions(clock.UtcNow);
                await db.SaveChangesAsync();
            }
        }

        await httpContext.SignOutAsync(CookieAuthenticationDefaults.AuthenticationScheme);
        httpContext.Response.StatusCode = StatusCodes.Status204NoContent;
    }

    private static Task SignInGuardianAsync(Guardian guardian, HttpContext httpContext, DateTimeOffset? codeLoginAt = null)
    {
        var claims = new List<Claim>
        {
            new(ClaimTypes.NameIdentifier, guardian.Id.ToString()),
            new(ClaimTypes.Role, UserRole.Guardian.ToString()),
            new(SecurityStampClaim.ClaimType, guardian.SecurityStamp.ToString()),
        };
        if (codeLoginAt is { } at)
            claims.Add(new Claim(CodeLoginClaimType, at.ToUnixTimeSeconds().ToString(System.Globalization.CultureInfo.InvariantCulture)));
        var identity = new ClaimsIdentity(claims, CookieAuthenticationDefaults.AuthenticationScheme);
        // Veli portalı çoğunlukla kişisel telefondan kullanılır. Kalıcı cookie sayesinde
        // tarayıcı kapanıp açılsa da aynı veli doğrudan kendi portalına döner; güvenlik damgası
        // kontrolü ve çıkış işlemi kopyalanmış/eski cookie'leri yine geçersiz kılar.
        var configuration = httpContext.RequestServices.GetRequiredService<IConfiguration>();
        var clock = httpContext.RequestServices.GetRequiredService<IClock>();
        var rememberedDays = Math.Clamp(configuration.GetValue("Auth:GuardianSessionDays", 30), 1, 365);
        var properties = new AuthenticationProperties
        {
            IsPersistent = true,
            AllowRefresh = true,
            ExpiresUtc = clock.UtcNow.AddDays(rememberedDays),
        };
        return httpContext.SignInAsync(
            CookieAuthenticationDefaults.AuthenticationScheme,
            new ClaimsPrincipal(identity),
            properties);
    }

    private static bool CanSetPasswordWithCode(ClaimsPrincipal principal, IClock clock) =>
        long.TryParse(principal.FindFirstValue(CodeLoginClaimType), out var seconds)
        && clock.UtcNow - DateTimeOffset.FromUnixTimeSeconds(seconds) <= CodeLoginPasswordWindow;

    private static async Task<IResult> MeAsync(ClaimsPrincipal principal, AbderaDbContext db, IPasswordHasher<Guardian> passwordHasher, IClock clock)
    {
        var id = Guid.Parse(principal.FindFirstValue(ClaimTypes.NameIdentifier)!);
        var guardian = await db.Guardians.AsNoTracking().SingleOrDefaultAsync(g => g.Id == id)
            ?? throw new ForbiddenException("Veli kaydı artık mevcut değil.");

        // AV: portal/uygulama her açılışta /me'yi çağırır - "son görülme" buradan. Koşul
        // sorgunun içinde: aynı 15 dakikada gelen ikinci açılış hiçbir satır yazmaz.
        var now = clock.UtcNow;
        var staleBefore = now - LastSeenThrottle;
        await db.Guardians
            .Where(g => g.Id == id && (g.LastSeenAt == null || g.LastSeenAt < staleBefore))
            .ExecuteUpdateAsync(set => set.SetProperty(g => g.LastSeenAt, now));

        return Results.Ok(new GuardianMeResponse(
            guardian.Id, guardian.FirstName, guardian.LastName, guardian.PhoneNumber,
            UsesDefaultPassword(guardian, passwordHasher), CanSetPasswordWithCode(principal, clock)));
    }

    // docs/10-decisions.md Q1: veli şifresini kendisi değiştirir. Mevcut şifre (henüz hiç
    // değiştirmediyse ad soyaddan türeyen varsayılan) doğrulanmadan yeni şifre yazılmaz.
    // Tek istisna AU5: WhatsApp koduyla girildikten sonraki 15 dakikada mevcut şifre sorulmaz
    // ("Şifremi unuttum" yolu). Şifre belirlenince oturum işaretsiz yenilenir, pencere kapanır.
    private static async Task<IResult> ChangePasswordAsync(
        ChangePasswordRequest request, ClaimsPrincipal principal, AbderaDbContext db, IClock clock,
        IPasswordHasher<Guardian> passwordHasher, HttpContext httpContext)
    {
        var id = Guid.Parse(principal.FindFirstValue(ClaimTypes.NameIdentifier)!);
        var guardian = await db.Guardians.SingleOrDefaultAsync(g => g.Id == id)
            ?? throw new ForbiddenException("Veli kaydı artık mevcut değil.");

        var newPassword = request.NewPassword ?? "";
        if (newPassword.Length < MinPasswordLength)
        {
            throw new ValidationFailedException(new Dictionary<string, string[]>
            {
                ["newPassword"] = [$"Yeni şifre en az {MinPasswordLength} karakter olmalı."],
            });
        }

        if (string.Equals(newPassword.Trim(), GuardianPasswordGenerator.Generate(guardian.FirstName, guardian.LastName), StringComparison.OrdinalIgnoreCase))
        {
            throw new ValidationFailedException(new Dictionary<string, string[]>
            {
                ["newPassword"] = ["Yeni şifre ad soyaddan türeyen ilk şifreyle aynı olamaz."],
            });
        }

        var viaCode = CanSetPasswordWithCode(principal, clock);
        if (!viaCode && !PasswordMatches(guardian, request.CurrentPassword, passwordHasher))
        {
            throw new ValidationFailedException(new Dictionary<string, string[]>
            {
                ["currentPassword"] = ["Mevcut şifre hatalı."],
            });
        }

        guardian.SetPassword(passwordHasher.HashPassword(guardian, newPassword), clock.UtcNow);
        db.AuditLogs.Add(AuditLog.Record(null, viaCode ? "guardian.password_set_with_code" : "guardian.password_changed", nameof(Guardian), guardian.Id, clock.UtcNow));
        await db.SaveChangesAsync();

        // SetPassword güvenlik damgasını yeniledi; mevcut oturum yeni damgayla tazelenmezse
        // veli şifresini değiştirdiği anda kendi oturumundan da atılırdı.
        await SignInGuardianAsync(guardian, httpContext);
        return Results.NoContent();
    }

    private const int MinPasswordLength = 6;
    private static readonly TimeSpan LastSeenThrottle = TimeSpan.FromMinutes(15);

    // Şifre kontrolünün tek yeri. Hiç şifre atanmamış veli (PasswordHash null) ad soyaddan
    // türeyen varsayılan şifreyle girer - büyük/küçük harf ve baştaki/sondaki boşluk
    // önemsenmez (telefon klavyesi ilk harfi büyütüyor). Atanmış hash varsa yalnızca o geçerli.
    private static bool PasswordMatches(Guardian guardian, string? password, IPasswordHasher<Guardian> passwordHasher)
    {
        if (guardian.PasswordHash is null)
        {
            // Zamanlama güvenliği: hash'li veliyle aynı maliyet.
            passwordHasher.VerifyHashedPassword(DummyGuardian, DummyPasswordHash, password ?? "");
            var expected = GuardianPasswordGenerator.Generate(guardian.FirstName, guardian.LastName);
            var candidate = (password ?? "").Trim().ToLowerInvariant();
            return expected.Length > 0 && CryptographicOperations.FixedTimeEquals(
                Encoding.UTF8.GetBytes(candidate), Encoding.UTF8.GetBytes(expected));
        }

        return passwordHasher.VerifyHashedPassword(guardian, guardian.PasswordHash, password ?? "")
            != PasswordVerificationResult.Failed;
    }

    private static bool UsesDefaultPassword(Guardian guardian, IPasswordHasher<Guardian> passwordHasher)
    {
        if (guardian.PasswordHash is null) return true;
        var defaultPassword = GuardianPasswordGenerator.Generate(guardian.FirstName, guardian.LastName);
        return passwordHasher.VerifyHashedPassword(guardian, guardian.PasswordHash, defaultPassword)
            != PasswordVerificationResult.Failed;
    }
}
