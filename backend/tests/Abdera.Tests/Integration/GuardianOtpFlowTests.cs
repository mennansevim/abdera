using System.Net;
using System.Net.Http.Json;
using Abdera.Api.Modules.Auth.Features;
using Abdera.Api.Modules.People.Domain;
using Abdera.Api.Modules.People.Features;
using Abdera.Api.Shared;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;

namespace Abdera.Tests.Integration;

public class GuardianOtpFlowTests : IClassFixture<AbderaWebApplicationFactory>
{
    private static int _phoneSequence = 1000;
    private readonly AbderaWebApplicationFactory _factory;

    public GuardianOtpFlowTests(AbderaWebApplicationFactory factory)
    {
        _factory = factory;
    }

    // AU6: her adımın kendi kovası var - yanlış şifreler kodla girişi ve şifre belirlemeyi kilitlemez.
    [Fact]
    public async Task Exhausted_password_limit_does_not_block_code_login_but_each_step_stays_limited()
    {
        var phone = await SeedGuardianAsync();
        using var limitedFactory = _factory.WithWebHostBuilder(builder =>
            builder.ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["RateLimiting:GuardianOtpPermitLimit"] = "2",
            })));
        using var client = limitedFactory.CreateClient();
        var login = new GuardianAuth.LoginRequest(phone, "wrong-password");

        Assert.Equal(HttpStatusCode.Unauthorized, (await client.PostAsJsonAsync("/api/guardian/login", login)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.PostAsJsonAsync("/api/guardian/login", login)).StatusCode);
        Assert.Equal(HttpStatusCode.TooManyRequests, (await client.PostAsJsonAsync("/api/guardian/login", login)).StatusCode);

        var code = await RequestCodeAsync(client, phone);
        var verify = await client.PostAsJsonAsync("/api/guardian/otp/verify", new GuardianAuth.VerifyOtpRequest(phone, code));
        Assert.Equal(HttpStatusCode.OK, verify.StatusCode);
        var setPassword = await client.PostAsJsonAsync("/api/guardian/change-password",
            new GuardianAuth.ChangePasswordRequest(null, "yeni-sifre-123"));
        Assert.Equal(HttpStatusCode.NoContent, setPassword.StatusCode);

        await RequestCodeAsync(client, phone);
        var thirdRequest = await client.PostAsJsonAsync("/api/guardian/otp/request", new GuardianAuth.RequestOtpRequest(phone));
        Assert.Equal(HttpStatusCode.TooManyRequests, thirdRequest.StatusCode);
    }

    [Fact]
    public async Task Otp_is_single_use_and_consumed_code_cannot_create_a_second_session()
    {
        var phone = await SeedGuardianAsync();
        var firstClient = _factory.CreateClient();
        var code = await RequestCodeAsync(firstClient, phone);

        var firstVerify = await firstClient.PostAsJsonAsync(
            "/api/guardian/otp/verify",
            new GuardianAuth.VerifyOtpRequest(phone, code));
        Assert.Equal(HttpStatusCode.OK, firstVerify.StatusCode);
        var rememberedCookie = firstVerify.Headers.GetValues("Set-Cookie").Single();
        Assert.Contains("expires=", rememberedCookie.ToLowerInvariant());

        var me = await firstClient.GetAsync("/api/guardian/me");
        Assert.Equal(HttpStatusCode.OK, me.StatusCode);

        using var secondClient = _factory.CreateClient();
        var replay = await secondClient.PostAsJsonAsync(
            "/api/guardian/otp/verify",
            new GuardianAuth.VerifyOtpRequest(phone, code));
        Assert.Equal(HttpStatusCode.Unauthorized, replay.StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await secondClient.GetAsync("/api/guardian/me")).StatusCode);
    }

    [Fact]
    public async Task Five_wrong_attempts_lock_the_code_even_when_correct_code_is_later_supplied()
    {
        await using var db = await _factory.CreateDbContextAsync();
        var phone = await SeedGuardianAsync();
        using var client = _factory.CreateClient();
        var code = await RequestCodeAsync(client, phone);

        for (var attempt = 0; attempt < 5; attempt++)
        {
            var wrongCode = code == "000000" ? "111111" : "000000";
            var response = await client.PostAsJsonAsync(
                "/api/guardian/otp/verify",
                new GuardianAuth.VerifyOtpRequest(phone, wrongCode));
            Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
        }

        var lockedResponse = await client.PostAsJsonAsync(
            "/api/guardian/otp/verify",
            new GuardianAuth.VerifyOtpRequest(phone, code));

        Assert.Equal(HttpStatusCode.Unauthorized, lockedResponse.StatusCode);
        var guardian = await db.Guardians.SingleAsync(item => item.PhoneNumber == phone);
        var persistedCode = await db.GuardianLoginCodes
            .OrderByDescending(item => item.CreatedAt)
            .FirstAsync(item => item.GuardianId == guardian.Id);
        Assert.Equal(5, persistedCode.Attempts);
        Assert.False(persistedCode.IsUsable(DateTimeOffset.UtcNow));
    }

    [Fact]
    public async Task Requesting_a_new_code_makes_the_previous_code_unusable_and_newest_code_succeeds()
    {
        var phone = await SeedGuardianAsync();
        using var client = _factory.CreateClient();
        var firstCode = await RequestCodeAsync(client, phone);
        var secondCode = await RequestCodeAsync(client, phone);

        // Çok düşük olasılıklı aynı OTP üretimini testin davranışını bozmadan tekrar isteyerek geç.
        if (secondCode == firstCode)
        {
            secondCode = await RequestCodeAsync(client, phone);
        }

        var oldCodeResponse = await client.PostAsJsonAsync(
            "/api/guardian/otp/verify",
            new GuardianAuth.VerifyOtpRequest(phone, firstCode));
        Assert.Equal(HttpStatusCode.Unauthorized, oldCodeResponse.StatusCode);

        var newestCodeResponse = await client.PostAsJsonAsync(
            "/api/guardian/otp/verify",
            new GuardianAuth.VerifyOtpRequest(phone, secondCode));
        Assert.Equal(HttpStatusCode.OK, newestCodeResponse.StatusCode);
    }

    [Fact]
    public async Task Unknown_phone_gets_generic_response_without_debug_code_or_persisted_login_code()
    {
        await using var db = await _factory.CreateDbContextAsync();
        using var client = _factory.CreateClient();
        var unknownPhone = NextPhone();
        var beforeCount = await db.GuardianLoginCodes.CountAsync();

        var response = await client.PostAsJsonAsync(
            "/api/guardian/otp/request",
            new GuardianAuth.RequestOtpRequest(unknownPhone));

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = (await response.Content.ReadFromJsonAsync<GuardianAuth.RequestOtpResponse>(TestJson.Options))!;
        Assert.Contains("kayıtlıysa", body.Message);
        Assert.Null(body.DebugCode);
        Assert.Equal(beforeCount, await db.GuardianLoginCodes.CountAsync());
    }

    [Theory]
    [InlineData("")]
    [InlineData("123")]
    [InlineData("telefon-değil")]
    public async Task Malformed_phone_is_rejected_before_creating_an_otp(string phone)
    {
        await using var db = await _factory.CreateDbContextAsync();
        using var client = _factory.CreateClient();
        var beforeCount = await db.GuardianLoginCodes.CountAsync();

        var response = await client.PostAsJsonAsync(
            "/api/guardian/otp/request",
            new GuardianAuth.RequestOtpRequest(phone));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal(beforeCount, await db.GuardianLoginCodes.CountAsync());
    }

    // Canlı QA turunda bulunan gerçek bug (bkz. AuthFlowTests.cs'teki admin/öğretmen
    // karşılığı): /api/auth/logout Guardian oturumu için de aynı paylaşılan cookie şemasını
    // kullanıyor (GuardianAuth.cs SignInGuardianAsync) - logout öncesi kopyalanmış bir
    // cookie'nin de düşmesi gerekiyor. Mobil uygulama veli çıkışında /api/guardian/logout'u çağırır;
    // o uç damgayı yenilemediği için iOS'ta (çerezi silmeyen istemci) çıkış kalıcı olmuyordu.
    [Theory]
    [InlineData("/api/auth/logout")]
    [InlineData("/api/guardian/logout")]
    public async Task Guardian_logout_invalidates_the_session_cookie_even_for_a_copy_kept_elsewhere(string logoutPath)
    {
        var phone = await SeedGuardianAsync();
        using var client = _factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        var code = await RequestCodeAsync(client, phone);

        var verifyResponse = await client.PostAsJsonAsync(
            "/api/guardian/otp/verify", new GuardianAuth.VerifyOtpRequest(phone, code));
        Assert.Equal(HttpStatusCode.OK, verifyResponse.StatusCode);
        var cookieValue = verifyResponse.Headers.GetValues("Set-Cookie").Single().Split(';')[0];

        var meRequest = new HttpRequestMessage(HttpMethod.Get, "/api/guardian/me");
        meRequest.Headers.Add("Cookie", cookieValue);
        Assert.Equal(HttpStatusCode.OK, (await client.SendAsync(meRequest)).StatusCode);

        var logoutRequest = new HttpRequestMessage(HttpMethod.Post, logoutPath);
        logoutRequest.Headers.Add("Cookie", cookieValue);
        Assert.Equal(HttpStatusCode.NoContent, (await client.SendAsync(logoutRequest)).StatusCode);

        var meAfterLogoutRequest = new HttpRequestMessage(HttpMethod.Get, "/api/guardian/me");
        meAfterLogoutRequest.Headers.Add("Cookie", cookieValue);
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.SendAsync(meAfterLogoutRequest)).StatusCode);
    }

    // AU5 ("Şifremi unuttum"): kodla giren veli mevcut şifreyi bilmeden kendi şifresini belirler;
    // belirleyince pencere kapanır ve yeni şifreyle girer.
    [Fact]
    public async Task Guardian_who_logs_in_with_code_sets_own_password_without_current_one()
    {
        var phone = await SeedGuardianAsync();
        using var client = _factory.CreateClient();
        var code = await RequestCodeAsync(client, phone);
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync(
            "/api/guardian/otp/verify", new GuardianAuth.VerifyOtpRequest(phone, code))).StatusCode);

        var me = (await client.GetFromJsonAsync<GuardianAuth.GuardianMeResponse>("/api/guardian/me", TestJson.Options))!;
        Assert.True(me.CanSetPasswordWithCode);

        Assert.Equal(HttpStatusCode.NoContent, (await client.PostAsJsonAsync(
            "/api/guardian/change-password", new GuardianAuth.ChangePasswordRequest(null, "KendiSifrem7"))).StatusCode);

        // Oturum işaretsiz yenilendi: ikinci kez mevcut şifresiz değiştirme yok.
        var after = (await client.GetFromJsonAsync<GuardianAuth.GuardianMeResponse>("/api/guardian/me", TestJson.Options))!;
        Assert.False(after.CanSetPasswordWithCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsJsonAsync(
            "/api/guardian/change-password", new GuardianAuth.ChangePasswordRequest(null, "BaskaSifre8"))).StatusCode);

        using var fresh = _factory.CreateClient();
        Assert.Equal(HttpStatusCode.OK, (await fresh.PostAsJsonAsync(
            "/api/guardian/login", new GuardianAuth.LoginRequest(phone, "KendiSifrem7"))).StatusCode);

        await using var db = await _factory.CreateDbContextAsync();
        var guardian = await db.Guardians.AsNoTracking().SingleAsync(g => g.PhoneNumber == phone);
        Assert.True(guardian.PasswordSetByGuardian);
        Assert.True(await db.AuditLogs.AnyAsync(a => a.Action == "guardian.password_set_with_code" && a.EntityId == guardian.Id));
    }

    [Fact]
    public async Task Password_login_still_requires_current_password_to_change_it()
    {
        var phone = await SeedGuardianAsync();
        using var client = _factory.CreateClient();
        var login = await client.PostAsJsonAsync("/api/guardian/login", new GuardianAuth.LoginRequest(phone, await IssuePasswordAsync(phone)));
        Assert.Equal(HttpStatusCode.OK, login.StatusCode);

        var me = (await client.GetFromJsonAsync<GuardianAuth.GuardianMeResponse>("/api/guardian/me", TestJson.Options))!;
        Assert.False(me.CanSetPasswordWithCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsJsonAsync(
            "/api/guardian/change-password", new GuardianAuth.ChangePasswordRequest(null, "KendiSifrem7"))).StatusCode);
    }

    // AX: kodla girip 15 dakikada şifre belirlememiş velinin oturumu sürer ve şifre ekranına
    // zorlanmaz (mobil mustChangePassword = canSetPasswordWithCode); sorulacak bir mevcut şifresi
    // olmadığından değiştirme isteği ona yeniden kodla girmesini söyler.
    [Fact]
    public async Task Guardian_without_a_password_is_not_trapped_after_the_code_window_closes()
    {
        // Örnek veli girişi şifresiz bir veliye kod işareti taşımayan oturum açar: 15 dakika sonrasıyla aynı durum.
        using var client = _factory.CreateClient();
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/api/guardian/debug-login", null)).StatusCode);

        var me = (await client.GetFromJsonAsync<GuardianAuth.GuardianMeResponse>("/api/guardian/me", TestJson.Options))!;
        Assert.False(me.CanSetPasswordWithCode);

        var nameDerived = GuardianPasswordGenerator.Generate(me.FirstName, me.LastName);
        var change = await client.PostAsJsonAsync("/api/guardian/change-password", new GuardianAuth.ChangePasswordRequest(nameDerived, "KendiSifrem7"));
        Assert.Equal(HttpStatusCode.BadRequest, change.StatusCode);
        var errors = (await change.Content.ReadFromJsonAsync<System.Text.Json.JsonElement>()).GetProperty("errors");
        Assert.Contains("WhatsApp koduyla", errors.GetProperty("currentPassword")[0].GetString());
    }

    // AV: "Veli girişleri" ekranı. Şifreyle ya da kodla giriş veliyi Aktif yapar ve ilk/son
    // giriş yazılır; şifre değişikliğinin oturumu yenilemesi giriş sayılmaz.
    [Fact]
    public async Task Password_and_code_logins_make_the_guardian_active_but_a_password_change_does_not_count_as_a_login()
    {
        var phone = await SeedGuardianAsync();
        using var admin = _factory.CreateClient();
        (await admin.PostAsJsonAsync("/api/auth/login", new Login.Request("admin@test.local", "Test1234!"))).EnsureSuccessStatusCode();
        async Task<Guardians.GuardianLoginResponse> RowAsync() =>
            (await (await admin.GetAsync("/api/guardians/logins"))
                .Content.ReadFromJsonAsync<List<Guardians.GuardianLoginResponse>>(TestJson.Options))!
            .Single(row => row.PhoneNumber == phone);

        var before = await RowAsync();
        Assert.Equal(Guardians.AccessStatus.NeverLoggedIn, before.AccessStatus);
        Assert.Null(before.FirstLoginAt);

        var issued = await IssuePasswordAsync(phone);
        using var portal = _factory.CreateClient();
        Assert.Equal(HttpStatusCode.OK, (await portal.PostAsJsonAsync("/api/guardian/login",
            new GuardianAuth.LoginRequest(phone, issued))).StatusCode);
        var afterPassword = await RowAsync();
        Assert.Equal(Guardians.AccessStatus.Active, afterPassword.AccessStatus);
        Assert.NotNull(afterPassword.FirstLoginAt);
        Assert.Equal(afterPassword.FirstLoginAt, afterPassword.LastLoginAt);
        Assert.NotNull(afterPassword.LastSeenAt);

        Assert.Equal(HttpStatusCode.NoContent, (await portal.PostAsJsonAsync("/api/guardian/change-password",
            new GuardianAuth.ChangePasswordRequest(issued, "YeniVeli55"))).StatusCode);
        Assert.Equal(afterPassword.LastLoginAt, (await RowAsync()).LastLoginAt);

        using var codeClient = _factory.CreateClient();
        var code = await RequestCodeAsync(codeClient, phone);
        Assert.Equal(HttpStatusCode.OK, (await codeClient.PostAsJsonAsync("/api/guardian/otp/verify",
            new GuardianAuth.VerifyOtpRequest(phone, code))).StatusCode);
        var afterCode = await RowAsync();
        Assert.Equal(afterPassword.FirstLoginAt, afterCode.FirstLoginAt);
        Assert.True(afterCode.LastLoginAt > afterPassword.LastLoginAt);
    }

    // AV: kalıcı oturumla giren veli her açılışta /me çağırır; son görülme 15 dakikada bir yazılır.
    [Fact]
    public async Task Opening_the_portal_refreshes_last_seen_only_when_it_is_stale()
    {
        var phone = await SeedGuardianAsync();
        var issued = await IssuePasswordAsync(phone);
        using var portal = _factory.CreateClient();
        Assert.Equal(HttpStatusCode.OK, (await portal.PostAsJsonAsync("/api/guardian/login",
            new GuardianAuth.LoginRequest(phone, issued))).StatusCode);

        var stale = DateTimeOffset.UtcNow.AddDays(-3);
        await using (var db = await _factory.CreateDbContextAsync())
        {
            await db.Guardians.Where(g => g.PhoneNumber == phone)
                .ExecuteUpdateAsync(set => set.SetProperty(g => g.LastSeenAt, stale));
        }

        Assert.Equal(HttpStatusCode.OK, (await portal.GetAsync("/api/guardian/me")).StatusCode);
        DateTimeOffset? refreshed;
        await using (var db = await _factory.CreateDbContextAsync())
        {
            refreshed = (await db.Guardians.AsNoTracking().SingleAsync(g => g.PhoneNumber == phone)).LastSeenAt;
        }
        Assert.True(refreshed > stale.AddDays(2));

        Assert.Equal(HttpStatusCode.OK, (await portal.GetAsync("/api/guardian/me")).StatusCode);
        await using (var db = await _factory.CreateDbContextAsync())
        {
            Assert.Equal(refreshed, (await db.Guardians.AsNoTracking().SingleAsync(g => g.PhoneNumber == phone)).LastSeenAt);
        }
    }

    // Okulun verdiği şifre (AA1): "Veli girişleri"ndeki "Şifre ver" ile aynı uç.
    private async Task<string> IssuePasswordAsync(string phone)
    {
        using var admin = _factory.CreateClient();
        (await admin.PostAsJsonAsync("/api/auth/login", new Login.Request("admin@test.local", "Test1234!"))).EnsureSuccessStatusCode();
        await using var db = await _factory.CreateDbContextAsync();
        var id = await db.Guardians.Where(g => g.PhoneNumber == phone).Select(g => g.Id).SingleAsync();
        return (await (await admin.PostAsync($"/api/guardians/{id}/reset-password", null))
            .Content.ReadFromJsonAsync<Guardians.ResetPasswordResponse>(TestJson.Options))!.Password;
    }

    private async Task<string> SeedGuardianAsync()
    {
        await using var db = await _factory.CreateDbContextAsync();
        var phone = NextPhone();
        db.Guardians.Add(Guardian.Create("OTP", "Test", phone, DateTimeOffset.UtcNow));
        await db.SaveChangesAsync();
        return phone;
    }

    private static async Task<string> RequestCodeAsync(HttpClient client, string phone)
    {
        var response = await client.PostAsJsonAsync(
            "/api/guardian/otp/request",
            new GuardianAuth.RequestOtpRequest(phone));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = (await response.Content.ReadFromJsonAsync<GuardianAuth.RequestOtpResponse>(TestJson.Options))!;
        return Assert.IsType<string>(body.DebugCode);
    }

    private static string NextPhone()
    {
        var sequence = Interlocked.Increment(ref _phoneSequence);
        return $"+9055800{sequence:D5}";
    }

    // Gerçek bir bug'ın regresyonu: gövdede phoneNumber yok/boş olduğunda uç nokta
    // NullReferenceException ile 500 dönüyordu. Kötü biçimli istek kontrollü 400 vermeli.
    [Theory]
    [InlineData("{}")]
    [InlineData("{\"phoneNumber\":null}")]
    [InlineData("{\"phoneNumber\":\"\"}")]
    [InlineData("{\"phoneNumber\":\"   \"}")]
    public async Task Otp_request_with_a_missing_phone_number_is_a_validation_error_not_a_server_error(string body)
    {
        var client = _factory.CreateClient();

        var response = await client.PostAsync(
            "/api/guardian/otp/request",
            new StringContent(body, System.Text.Encoding.UTF8, "application/json"));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    // Aynı sınıf hata admin ucunda da vardı: geçersiz telefonla veli oluşturmak 500 dönüyordu.
    [Fact]
    public async Task Creating_a_guardian_with_an_invalid_phone_number_is_a_validation_error_not_a_server_error()
    {
        var admin = _factory.CreateClient();
        (await admin.PostAsJsonAsync(
            "/api/auth/login",
            new Abdera.Api.Modules.Auth.Features.Login.Request("admin@test.local", "Test1234!")))
            .EnsureSuccessStatusCode();

        var response = await admin.PostAsJsonAsync(
            "/api/guardians",
            new Guardians.CreateRequest("Test", "Veli", "gecersiz-numara"));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    // Gerçek bir bug'ın regresyonu: eksik/geçersiz query parametresi Minimal API'nin
    // BadHttpRequestException'ını üretiyor, bu da global handler'da yakalanmadığı için
    // istemci hatası 500 olarak dönüyordu. İstemci hatası 4xx olmalı - aksi halde gerçek
    // sunucu hataları da loglarda bu gürültünün içinde kayboluyor.
    [Fact]
    public async Task A_missing_required_query_parameter_is_a_client_error_not_a_server_error()
    {
        var client = _factory.CreateClient();
        (await client.PostAsJsonAsync(
            "/api/auth/login",
            new Abdera.Api.Modules.Auth.Features.Login.Request("admin@test.local", "Test1234!")))
            .EnsureSuccessStatusCode();

        // from/to zorunlu ama gönderilmiyor.
        var response = await client.GetAsync("/api/calendar");

        Assert.True(
            (int)response.StatusCode >= 400 && (int)response.StatusCode < 500,
            $"eksik parametre için 4xx bekleniyordu, {(int)response.StatusCode} döndü");
    }
}
