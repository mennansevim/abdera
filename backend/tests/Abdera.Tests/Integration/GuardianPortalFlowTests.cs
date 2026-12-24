using System.Net;
using System.Net.Http.Json;
using Abdera.Api.Modules.Attendance.Domain;
using Abdera.Api.Modules.Auth.Domain;
using Abdera.Api.Modules.Auth.Features;
using Abdera.Api.Modules.Banking.Domain;
using Abdera.Api.Modules.Messaging.Domain;
using Abdera.Api.Modules.Messaging.Features;
using Abdera.Api.Modules.People.Domain;
using Abdera.Api.Modules.People.Features;
using Abdera.Api.Modules.Progress.Domain;
using Abdera.Api.Modules.Progress.Features;
using Abdera.Api.Modules.Scheduling.Features;
using Abdera.Api.Shared;
using Microsoft.EntityFrameworkCore;
using Abdera.Api.Modules.Messaging.Infrastructure;
using Microsoft.Extensions.Logging.Abstractions;

namespace Abdera.Tests.Integration;

// docs/10-decisions.md Karar F reversal: veli telefon + WhatsApp OTP ile giriş yapıp yalnızca
// kendi öğrencisinin listesini/takvimini görebilmeli, RSVP'sini kendisi ayarlayabilmeli - ve
// başka bir veliye ait öğrenci/derse asla erişememeli.
public class GuardianPortalFlowTests : IClassFixture<AbderaWebApplicationFactory>
{
    private readonly AbderaWebApplicationFactory _factory;

    public GuardianPortalFlowTests(AbderaWebApplicationFactory factory)
    {
        _factory = factory;
    }

    private async Task<HttpClient> CreateAdminClientAsync()
    {
        var client = _factory.CreateClient();
        var response = await client.PostAsJsonAsync("/api/auth/login", new Login.Request("admin@test.local", "Test1234!"));
        response.EnsureSuccessStatusCode();
        return client;
    }

    private record SeededLesson(Guid LessonId, Guid StudentId, Guid GuardianId, string GuardianPhone, string TeacherName, string InstrumentName);

    // AttendanceAndChangesFlowTests.SeedLessonAsync ile aynı zinciri kurar, tek fark: telefon
    // numarasını teste geri döndürür (OTP isteği için gerekli).
    private static async Task<SeededLesson> SeedLessonAsync(HttpClient admin, string suffix)
    {
        var instruments = await (await admin.GetAsync("/api/instruments"))
            .Content.ReadFromJsonAsync<List<Instruments.InstrumentResponse>>(TestJson.Options);
        var piano = instruments!.Single(i => i.Code == "PIANO");

        var teacherEmail = $"teacher-{suffix}@test.local";
        var teacherCreate = (await (await admin.PostAsJsonAsync("/api/teachers",
                new Teachers.CreateRequest($"Öğretmen{suffix}", "Soyad", [piano.Id], teacherEmail)))
            .Content.ReadFromJsonAsync<Teachers.CreateResponse>(TestJson.Options))!;

        var student = (await (await admin.PostAsJsonAsync("/api/students",
                new Students.CreateRequest($"Öğrenci{suffix}", "Soyad", new DateOnly(2014, 1, 1))))
            .Content.ReadFromJsonAsync<Students.StudentResponse>(TestJson.Options))!;

        var phoneDigits = TestPhones.NextDigits();
        var rawPhone = $"0555{phoneDigits}";
        var guardian = (await (await admin.PostAsJsonAsync("/api/guardians",
                new Guardians.CreateRequest($"Veli{suffix}", "Soyad", rawPhone)))
            .Content.ReadFromJsonAsync<Guardians.GuardianResponse>(TestJson.Options))!;

        await admin.PostAsJsonAsync($"/api/students/{student.Id}/guardians",
            new LinkGuardianToStudent.Request(guardian.Id, "anne", true));

        var enrollment = (await (await admin.PostAsJsonAsync($"/api/students/{student.Id}/enrollments",
                new Enrollments.CreateRequest(teacherCreate.Teacher.Id, piano.Id, new DateOnly(2026, 8, 1))))
            .Content.ReadFromJsonAsync<Enrollments.EnrollmentResponse>(TestJson.Options))!;

        var dayOfWeek = suffix.GetHashCode() % 2 == 0 ? DayOfWeek.Monday : DayOfWeek.Wednesday;
        var seriesResponse = await admin.PostAsJsonAsync("/api/lesson-series", new LessonSeriesFeatures.CreateRequest(
            enrollment.Id, dayOfWeek, new TimeOnly(17, 0), 45, DateOnly.FromDateTime(DateTime.UtcNow), null));
        var created = (await seriesResponse.Content.ReadFromJsonAsync<LessonSeriesFeatures.CreateResponse>(TestJson.Options))!;
        Assert.True(created.Generation.Created > 0);

        var lessonsResponse = await admin.GetAsync(
            $"/api/calendar?from={Uri.EscapeDataString(DateTimeOffset.UtcNow.ToString("O"))}&to={Uri.EscapeDataString(DateTimeOffset.UtcNow.AddDays(90).ToString("O"))}&teacherId={teacherCreate.Teacher.Id}");
        var lessons = await lessonsResponse.Content.ReadFromJsonAsync<List<Calendar.LessonResponse>>(TestJson.Options);
        var lesson = lessons!.OrderBy(l => l.StartAt).First();

        return new SeededLesson(
            lesson.Id, student.Id, guardian.Id, rawPhone,
            $"Öğretmen{suffix} Soyad", piano.Name);
    }

    private static async Task<HttpClient> LoginAsGuardianAsync(AbderaWebApplicationFactory factory, string rawPhone)
    {
        var client = factory.CreateClient();

        var otpRequest = await client.PostAsJsonAsync("/api/guardian/otp/request", new GuardianAuth.RequestOtpRequest(rawPhone));
        Assert.Equal(HttpStatusCode.OK, otpRequest.StatusCode);
        var otpBody = (await otpRequest.Content.ReadFromJsonAsync<GuardianAuth.RequestOtpResponse>(TestJson.Options))!;
        Assert.False(string.IsNullOrEmpty(otpBody.DebugCode)); // Development ortamında dolu gelmeli.

        var verify = await client.PostAsJsonAsync("/api/guardian/otp/verify", new GuardianAuth.VerifyOtpRequest(rawPhone, otpBody.DebugCode!));
        Assert.Equal(HttpStatusCode.OK, verify.StatusCode);

        return client;
    }

    // docs/10-decisions.md AX: ad soyaddan türeyen şifre (soyad + adın ilk harfi) hiçbir velide
    // geçmez. Okulun verdiği rastgele şifreyle girilir, veli onu kendi şifresiyle değiştirir.
    [Fact]
    public async Task Guardian_cannot_use_the_name_derived_password_but_logs_in_with_the_issued_one_and_changes_it()
    {
        var admin = await CreateAdminClientAsync();
        const string rawPhone = "05557771234";
        var guardian = (await (await admin.PostAsJsonAsync("/api/guardians",
                new Guardians.CreateRequest("Mennan", "Sevim", rawPhone)))
            .Content.ReadFromJsonAsync<Guardians.GuardianResponse>(TestJson.Options))!;

        using var client = _factory.CreateClient();
        async Task<HttpResponseMessage> LoginAsync(HttpClient http, string password, string phone = rawPhone) =>
            await http.PostAsJsonAsync("/api/guardian/login", new GuardianAuth.LoginRequest(phone, password));

        // Şifresiz veli, yanlış şifre ve kayıtsız numara birbirinden ayırt edilemez.
        var nameDerived = await LoginAsync(client, "sevimm");
        Assert.Equal(HttpStatusCode.Unauthorized, nameDerived.StatusCode);
        var unknownPhone = await LoginAsync(client, "sevimm", "05557779999");
        Assert.Equal(HttpStatusCode.Unauthorized, unknownPhone.StatusCode);
        Assert.Equal(await DetailAsync(unknownPhone), await DetailAsync(nameDerived));
        Assert.Equal(HttpStatusCode.Unauthorized, (await LoginAsync(client, "")).StatusCode);

        var issued = (await (await admin.PostAsync($"/api/guardians/{guardian.Id}/reset-password", null))
            .Content.ReadFromJsonAsync<Guardians.ResetPasswordResponse>(TestJson.Options))!;
        Assert.Matches("^[0-9]{6}$", issued.Password);
        Assert.Equal(HttpStatusCode.Unauthorized, (await LoginAsync(client, "sevimm")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await LoginAsync(client, issued.Password)).StatusCode);

        // Mevcut şifre hatalıysa, yeni şifre kısaysa ya da ad soyad deseniyse reddedilir.
        async Task<HttpStatusCode> ChangeAsync(string current, string next) =>
            (await client.PostAsJsonAsync("/api/guardian/change-password", new GuardianAuth.ChangePasswordRequest(current, next))).StatusCode;
        Assert.Equal(HttpStatusCode.BadRequest, await ChangeAsync("yanlis", "YeniSifre1"));
        Assert.Equal(HttpStatusCode.BadRequest, await ChangeAsync(issued.Password, "kisa"));
        Assert.Equal(HttpStatusCode.BadRequest, await ChangeAsync(issued.Password, "SEVIMM"));
        Assert.Equal(HttpStatusCode.NoContent, await ChangeAsync(issued.Password, "YeniSifre1"));

        // Oturum şifre değişikliğinden sonra da geçerli kalır (güvenlik damgası tazelendi).
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/api/guardian/me")).StatusCode);

        using var fresh = _factory.CreateClient();
        Assert.Equal(HttpStatusCode.Unauthorized, (await LoginAsync(fresh, issued.Password)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await LoginAsync(fresh, "YeniSifre1")).StatusCode);

        var reset = (await (await admin.PostAsync($"/api/guardians/{guardian.Id}/reset-password", null))
            .Content.ReadFromJsonAsync<Guardians.ResetPasswordResponse>(TestJson.Options))!;
        using var afterReset = _factory.CreateClient();
        Assert.Equal(HttpStatusCode.Unauthorized, (await LoginAsync(afterReset, "YeniSifre1")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await LoginAsync(afterReset, reset.Password)).StatusCode);
    }

    // AX: AA öncesi sıfırlamalar ad soyad desenini hash olarak yazmıştı; şifre birebir tutsa da
    // geçmez. Migration o şifreyle açılmış oturumları düşürür, geçerli şifresi olanlara dokunmaz.
    [Fact]
    public async Task Legacy_name_derived_hashes_are_rejected_and_only_their_sessions_are_closed()
    {
        var admin = await CreateAdminClientAsync();
        async Task<(Guid Id, string Phone)> CreateAsync(string lastName, string phone) =>
            ((await (await admin.PostAsJsonAsync("/api/guardians", new Guardians.CreateRequest("Eski", lastName, phone)))
                .Content.ReadFromJsonAsync<Guardians.GuardianResponse>(TestJson.Options))!.Id, phone);

        var legacy = await CreateAsync("Desenli", "05557771301");
        var none = await CreateAsync("Sifresiz", "05557771302");
        var issued = await CreateAsync("Okullu", "05557771303");
        var own = await CreateAsync("Kendisi", "05557771304");
        (await admin.PostAsync($"/api/guardians/{issued.Id}/reset-password", null)).EnsureSuccessStatusCode();

        await using var db = await _factory.CreateDbContextAsync();
        var hasher = new Microsoft.AspNetCore.Identity.PasswordHasher<Guardian>();
        var legacyGuardian = await db.Guardians.SingleAsync(g => g.Id == legacy.Id);
        var legacyHash = hasher.HashPassword(legacyGuardian, "desenlie");
        await db.Guardians.Where(g => g.Id == legacy.Id)
            .ExecuteUpdateAsync(set => set.SetProperty(g => g.PasswordHash, legacyHash));
        var ownGuardian = await db.Guardians.SingleAsync(g => g.Id == own.Id);
        ownGuardian.SetPassword(hasher.HashPassword(ownGuardian, "KendiSifrem7"), DateTimeOffset.UtcNow);
        await db.SaveChangesAsync();

        using var client = _factory.CreateClient();
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.PostAsJsonAsync("/api/guardian/login",
            new GuardianAuth.LoginRequest(legacy.Phone, "desenlie"))).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync("/api/guardian/login",
            new GuardianAuth.LoginRequest(own.Phone, "KendiSifrem7"))).StatusCode);

        // Yönetici eski şifreyi göremez; yeni şifre vermesi gerekir. Gösterilmeyen şifre audit'e düşmez.
        var revealed = (await (await admin.PostAsync($"/api/guardians/{legacy.Id}/reveal-password", null))
            .Content.ReadFromJsonAsync<Guardians.RevealPasswordResponse>(TestJson.Options))!;
        Assert.Null(revealed.Password);
        Assert.Equal(Guardians.PasswordState.Legacy, revealed.PasswordState);
        Assert.False(await db.AuditLogs.AnyAsync(a => a.Action == "guardian.password_viewed" && a.EntityId == legacy.Id));

        Guid[] ids = [legacy.Id, none.Id, issued.Id, own.Id];
        async Task<Dictionary<Guid, Guid>> StampsAsync() =>
            await db.Guardians.AsNoTracking().Where(g => ids.Contains(g.Id)).ToDictionaryAsync(g => g.Id, g => g.SecurityStamp);
        var before = await StampsAsync();
        await db.Database.ExecuteSqlRawAsync(Abdera.Api.Modules.People.Persistence.Migrations.CloseNameDerivedGuardianLogins.CloseSessionsSql);
        var after = await StampsAsync();
        Assert.NotEqual(before[legacy.Id], after[legacy.Id]);
        Assert.NotEqual(before[none.Id], after[none.Id]);
        Assert.NotEqual(after[legacy.Id], after[none.Id]);
        Assert.Equal(before[issued.Id], after[issued.Id]);
        Assert.Equal(before[own.Id], after[own.Id]);
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/api/guardian/me")).StatusCode);
    }

    private static async Task<string?> DetailAsync(HttpResponseMessage response) =>
        (await response.Content.ReadFromJsonAsync<System.Text.Json.JsonElement>()).GetProperty("detail").GetString();

    // docs/10-decisions.md AA: "Veli girişleri" ekranı. Yönetici her velinin şifre durumunu görür;
    // okulun verdiği şifreyi tekrar görebilir, velinin kendi belirlediği şifreyi göremez (yalnızca
    // sıfırlar); şifre hiç verilmediyse gösterilecek bir şey yoktur (AX). Göstermek audit'e düşer, şifrenin kendisi düşmez.
    [Fact]
    public async Task Admin_sees_guardian_login_states_and_can_reveal_school_issued_passwords_only()
    {
        var admin = await CreateAdminClientAsync();
        const string rawPhone = "05557775566";
        var guardian = (await (await admin.PostAsJsonAsync("/api/guardians",
                new Guardians.CreateRequest("Ayşe Nur", "Çelik", rawPhone)))
            .Content.ReadFromJsonAsync<Guardians.GuardianResponse>(TestJson.Options))!;
        var student = (await (await admin.PostAsJsonAsync("/api/students",
                new Students.CreateRequest("Deniz", "Çelik", new DateOnly(2015, 3, 1))))
            .Content.ReadFromJsonAsync<Students.StudentResponse>(TestJson.Options))!;
        await admin.PostAsJsonAsync($"/api/students/{student.Id}/guardians",
            new LinkGuardianToStudent.Request(guardian.Id, "anne", true));

        async Task<Guardians.GuardianLoginResponse> RowAsync() =>
            (await (await admin.GetAsync("/api/guardians/logins"))
                .Content.ReadFromJsonAsync<List<Guardians.GuardianLoginResponse>>(TestJson.Options))!
            .Single(row => row.Id == guardian.Id);
        async Task<Guardians.RevealPasswordResponse> RevealAsync() =>
            (await (await admin.PostAsync($"/api/guardians/{guardian.Id}/reveal-password", null))
                .Content.ReadFromJsonAsync<Guardians.RevealPasswordResponse>(TestJson.Options))!;

        var initial = await RowAsync();
        Assert.Equal(Guardians.PasswordState.Default, initial.PasswordState);
        Assert.Equal(["Deniz Çelik"], initial.StudentNames);
        Assert.Null((await RevealAsync()).Password);

        var reset = (await (await admin.PostAsync($"/api/guardians/{guardian.Id}/reset-password", null))
            .Content.ReadFromJsonAsync<Guardians.ResetPasswordResponse>(TestJson.Options))!;
        Assert.Equal(Guardians.PasswordState.Issued, (await RowAsync()).PasswordState);
        Assert.Equal(reset.Password, (await RevealAsync()).Password);

        // Veli kendi şifresini belirleyince okul onu göremez; saklı kopya da silinir.
        using var portal = _factory.CreateClient();
        Assert.Equal(HttpStatusCode.OK,
            (await portal.PostAsJsonAsync("/api/guardian/login", new GuardianAuth.LoginRequest(rawPhone, reset.Password))).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await portal.PostAsJsonAsync("/api/guardian/change-password",
            new GuardianAuth.ChangePasswordRequest(reset.Password, "VeliSifresi9"))).StatusCode);

        Assert.Equal(Guardians.PasswordState.GuardianSet, (await RowAsync()).PasswordState);
        var hidden = await RevealAsync();
        Assert.Null(hidden.Password);
        Assert.Equal(Guardians.PasswordState.GuardianSet, hidden.PasswordState);

        await using (var db = await _factory.CreateDbContextAsync())
        {
            var stored = await db.Guardians.AsNoTracking().SingleAsync(g => g.Id == guardian.Id);
            Assert.Null(stored.IssuedPasswordProtected);
            Assert.True(stored.PasswordSetByGuardian);
            // Tek başarılı gösterim (okulun şifresi) audit'te; gösterilecek şifre yoksa yazılmaz.
            Assert.Equal(1, await db.AuditLogs.CountAsync(a => a.Action == "guardian.password_viewed" && a.EntityId == guardian.Id));
            Assert.Equal(1, await db.AuditLogs.CountAsync(a => a.Action == "guardian.password_reset" && a.EntityId == guardian.Id));
            var guardianAudit = await db.AuditLogs.AsNoTracking().Where(a => a.EntityId == guardian.Id).ToListAsync();
            Assert.DoesNotContain(guardianAudit, a => (a.AfterJson ?? "").Contains(reset.Password) || (a.BeforeJson ?? "").Contains(reset.Password));
        }

        // Okul yeniden sıfırlayınca şifre tekrar okulun elinde.
        var again = (await (await admin.PostAsync($"/api/guardians/{guardian.Id}/reset-password", null))
            .Content.ReadFromJsonAsync<Guardians.ResetPasswordResponse>(TestJson.Options))!;
        Assert.Equal(again.Password, (await RevealAsync()).Password);
    }

    // docs/10-decisions.md R2: yeni veliye panel adresini ileten karşılama mesajı bildirim onayı
    // kapalıyken de BİR KEZ gider; onay kapalı kalır ve sonraki hiçbir bildirim geçmez. Şifre
    // WhatsApp'tan gönderilmez; velinin kendi istediği giriş kodu (AU) onaydan bağımsızdır.
    [Fact]
    public async Task New_guardian_gets_one_welcome_message_without_consent_and_nothing_after()
    {
        var admin = await CreateAdminClientAsync();
        const string rawPhone = "05557774321";
        var guardian = (await (await admin.PostAsJsonAsync("/api/guardians",
                new Guardians.CreateRequest("Karsilama", "Velisi", rawPhone)))
            .Content.ReadFromJsonAsync<Guardians.GuardianResponse>(TestJson.Options))!;
        (await admin.PatchAsJsonAsync($"/api/guardians/{guardian.Id}",
            new Guardians.UpdateRequest("Karsilama", "Velisi", rawPhone, NotificationConsent: false))).EnsureSuccessStatusCode();

        // Karşılama borcu açıkken bile yalnızca karşılama şablonları geçer; hatırlatma ve serbest metin geçmez.
        await using (var gateDb = await _factory.CreateDbContextAsync())
        {
            var gate = new ConsentGatedWhatsAppClient(
                new FakeWhatsAppClient(NullLogger<FakeWhatsAppClient>.Instance), gateDb,
                NullLogger<ConsentGatedWhatsAppClient>.Instance);
            var noParameters = new Dictionary<string, string>();
            Assert.False((await gate.SendTemplateAsync(guardian.PhoneNumber, "lesson_reminder_rsvp", noParameters)).Success);
            Assert.False((await gate.SendFreeTextAsync(guardian.PhoneNumber, "merhaba")).Success);
            Assert.True((await gate.SendTemplateAsync(guardian.PhoneNumber, WhatsAppTemplateNames.GuardianWelcome, noParameters)).Success);
            // AU: velinin kendi istediği giriş kodu onaya bakmaz; ama yalnızca kayıtlı veli numarasına gider.
            Assert.True((await gate.SendAuthenticationCodeAsync(guardian.PhoneNumber, "guardian_login_otp", "123456")).Success);
            Assert.False((await gate.SendAuthenticationCodeAsync("+905559998877", "guardian_login_otp", "123456")).Success);
        }

        var first = (await (await admin.PostAsync($"/api/guardians/{guardian.Id}/reset-password", null))
            .Content.ReadFromJsonAsync<Guardians.ResetPasswordResponse>(TestJson.Options))!;
        Assert.Contains("Karşılama mesajı WhatsApp'tan gönderildi.", first.Message);
        Assert.Contains("Şifre veliye otomatik gitmez", first.Message);

        await using (var db = await _factory.CreateDbContextAsync())
        {
            var stored = await db.Guardians.AsNoTracking().SingleAsync(g => g.Id == guardian.Id);
            Assert.False(stored.WelcomeMessagePending);
            Assert.False(stored.NotificationConsent);
            Assert.Equal(1, await db.AuditLogs.CountAsync(a =>
                a.Action == "guardian.welcome_message_sent" && a.EntityId == guardian.Id));

            // BK: gönderim Mesaj Merkezi'nde gönderilenler arasında, veli adıyla görünür.
            var recent = (await (await admin.GetAsync("/api/notifications?view=Recent&pageSize=100"))
                .Content.ReadFromJsonAsync<PagedResponse<Notifications.NotificationJobResponse>>(TestJson.Options))!;
            var row = Assert.Single(recent.Items, item => item.ReferenceId == guardian.Id);
            Assert.Equal(NotificationJobType.GuardianWelcome, row.Type);
            Assert.Equal(NotificationJobStatus.Sent, row.Status);
            Assert.Equal("Karsilama Velisi", row.GuardianName);
            var message = await db.WhatsAppMessages.AsNoTracking().SingleAsync(m => m.NotificationJobId == row.Id);
            Assert.StartsWith("Merhaba Karsilama,", message.BodySnapshot);
            Assert.NotNull(message.ProviderMessageId);
        }

        // Borç kapandı: ikinci sıfırlamada karşılama mesajı yeniden denenmez.
        var second = (await (await admin.PostAsync($"/api/guardians/{guardian.Id}/reset-password", null))
            .Content.ReadFromJsonAsync<Guardians.ResetPasswordResponse>(TestJson.Options))!;
        Assert.DoesNotContain("Karşılama", second.Message);
        Assert.Contains("Şifre veliye otomatik gitmez", second.Message);

        // Borç kapandıktan sonra karşılama şablonları da onaya tabidir.
        await using (var closedDb = await _factory.CreateDbContextAsync())
        {
            var closedGate = new ConsentGatedWhatsAppClient(
                new FakeWhatsAppClient(NullLogger<FakeWhatsAppClient>.Instance), closedDb,
                NullLogger<ConsentGatedWhatsAppClient>.Instance);
            Assert.False((await closedGate.SendTemplateAsync(
                guardian.PhoneNumber, WhatsAppTemplateNames.GuardianWelcome, new Dictionary<string, string>())).Success);
        }
    }

    // BK3: kayıt tutulmadan gitmiş karşılamalar eldeki izlerden yazılır; giriş kodu karşılama sayılmaz,
    // izi olmayan veliye satır uydurulmaz, ikinci çalıştırma tekrar yazmaz.
    [Fact]
    public async Task Welcome_backfill_records_only_past_sends_with_evidence_and_only_once()
    {
        var admin = await CreateAdminClientAsync();
        async Task<Guardians.GuardianResponse> CreateAsync(string name) =>
            (await (await admin.PostAsJsonAsync("/api/guardians", new Guardians.CreateRequest(name, "Eski", TestPhones.Next())))
                .Content.ReadFromJsonAsync<Guardians.GuardianResponse>(TestJson.Options))!;
        var delivered = await CreateAsync("Teslim");
        var audited = await CreateAsync("Denetim");
        var otpOnly = await CreateAsync("Kod");
        var sentAt = new DateTimeOffset(2026, 12, 1, 10, 0, 0, TimeSpan.Zero);
        var wamid = $"wamid.{Guid.NewGuid():N}";

        await using var db = await _factory.CreateDbContextAsync();
        void AddStatus(string id, string phone, string status, string? category, DateTimeOffset at) =>
            db.WhatsAppWebhookEvents.Add(WhatsAppWebhookEvent.Receive($"evt-{Guid.NewGuid():N}", "unknown",
                System.Text.Json.JsonSerializer.Serialize(new
                {
                    entry = new[] { new { changes = new[] { new { value = new { statuses = new[]
                        { new { id, status, recipient_id = phone.TrimStart('+'), pricing = category is null ? null : new { category } } } } } } } },
                }), at));
        Guid[] ids = [delivered.Id, audited.Id, otpOnly.Id];
        await db.Guardians.Where(g => ids.Contains(g.Id)).ExecuteUpdateAsync(s => s.SetProperty(g => g.WelcomeMessagePending, false));
        foreach (var id in ids)
            db.AuditLogs.Add(AuditLog.Record(null, "guardian.password_reset", nameof(Guardian), id, sentAt));
        AddStatus($"wamid.otp-{Guid.NewGuid():N}", delivered.PhoneNumber, "delivered", "authentication", sentAt.AddSeconds(2));
        AddStatus(wamid, delivered.PhoneNumber, "sent", "utility", sentAt.AddSeconds(9));
        AddStatus(wamid, delivered.PhoneNumber, "read", null, sentAt.AddSeconds(20));
        AddStatus($"wamid.otp-{Guid.NewGuid():N}", otpOnly.PhoneNumber, "delivered", "authentication", sentAt.AddSeconds(5));
        db.AuditLogs.Add(AuditLog.Record(null, "guardian.welcome_message_sent", nameof(Guardian), audited.Id, sentAt));
        await db.SaveChangesAsync();

        await GuardianWelcomeBackfill.RecordPastSendsAsync(db);
        await db.SaveChangesAsync();
        Assert.Equal(0, await GuardianWelcomeBackfill.RecordPastSendsAsync(db));

        var recent = (await (await admin.GetAsync("/api/notifications?view=Recent&pageSize=100"))
            .Content.ReadFromJsonAsync<PagedResponse<Notifications.NotificationJobResponse>>(TestJson.Options))!;
        var deliveredRow = Assert.Single(recent.Items, item => item.ReferenceId == delivered.Id);
        Assert.Equal("read", deliveredRow.DeliveryStatus);
        Assert.Equal(sentAt, deliveredRow.SentAt);
        Assert.Null(Assert.Single(recent.Items, item => item.ReferenceId == audited.Id).DeliveryStatus);
        Assert.DoesNotContain(recent.Items, item => item.ReferenceId == otpOnly.Id);
    }

    [Fact]
    public async Task Guardian_can_otp_login_see_own_student_and_set_rsvp()
    {
        await using var db = await _factory.CreateDbContextAsync();
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLessonAsync(admin, "gp1");

        using var guardianClient = await LoginAsGuardianAsync(_factory, seeded.GuardianPhone);

        var students = await (await guardianClient.GetAsync("/api/guardian/me/students"))
            .Content.ReadFromJsonAsync<List<GuardianPortal.GuardianStudentResponse>>(TestJson.Options);
        var own = students!.Single(s => s.StudentId == seeded.StudentId);
        Assert.Equal(seeded.InstrumentName, own.InstrumentName);
        Assert.Equal(seeded.TeacherName, own.TeacherName);

        var from = Uri.EscapeDataString(DateTimeOffset.UtcNow.ToString("O"));
        var to = Uri.EscapeDataString(DateTimeOffset.UtcNow.AddDays(90).ToString("O"));
        var calendarResponse = await guardianClient.GetAsync($"/api/guardian/me/students/{seeded.StudentId}/calendar?from={from}&to={to}");
        Assert.Equal(HttpStatusCode.OK, calendarResponse.StatusCode);
        var lessons = await calendarResponse.Content.ReadFromJsonAsync<List<GuardianPortal.GuardianLessonResponse>>(TestJson.Options);
        Assert.Contains(lessons!, l => l.Id == seeded.LessonId);

        var rsvpResponse = await guardianClient.PostAsJsonAsync(
            $"/api/guardian/me/lessons/{seeded.LessonId}/rsvp", new GuardianPortal.SetRsvpRequest(RsvpResponse.Attending));
        Assert.Equal(HttpStatusCode.OK, rsvpResponse.StatusCode);

        var rsvp = await db.LessonRsvps.AsNoTracking().SingleAsync(r => r.LessonId == seeded.LessonId && r.GuardianId == seeded.GuardianId);
        Assert.Equal(RsvpResponse.Attending, rsvp.Response);
        Assert.Equal(RsvpSource.GuardianWeb, rsvp.Source);
    }

    [Fact]
    public async Task Guardian_cannot_see_or_rsvp_for_a_student_that_is_not_theirs()
    {
        var admin = await CreateAdminClientAsync();
        var mine = await SeedLessonAsync(admin, "gp2a");
        var someoneElses = await SeedLessonAsync(admin, "gp2b");

        using var guardianClient = await LoginAsGuardianAsync(_factory, mine.GuardianPhone);

        var from = Uri.EscapeDataString(DateTimeOffset.UtcNow.ToString("O"));
        var to = Uri.EscapeDataString(DateTimeOffset.UtcNow.AddDays(90).ToString("O"));
        var calendarResponse = await guardianClient.GetAsync($"/api/guardian/me/students/{someoneElses.StudentId}/calendar?from={from}&to={to}");
        Assert.Equal(HttpStatusCode.Forbidden, calendarResponse.StatusCode);

        var rsvpResponse = await guardianClient.PostAsJsonAsync(
            $"/api/guardian/me/lessons/{someoneElses.LessonId}/rsvp", new GuardianPortal.SetRsvpRequest(RsvpResponse.Attending));
        Assert.Equal(HttpStatusCode.Forbidden, rsvpResponse.StatusCode);
    }

    [Fact]
    public async Task Guardian_portal_data_is_scoped_to_the_logged_in_guardian()
    {
        await using var db = await _factory.CreateDbContextAsync();
        var admin = await CreateAdminClientAsync();
        var mine = await SeedLessonAsync(admin, "gp-data-a");
        var someoneElses = await SeedLessonAsync(admin, "gp-data-b");
        var now = DateTimeOffset.UtcNow;

        db.VirtualIbans.Add(VirtualIban.Create(mine.GuardianId, "TR000000000000000000000001", "FakeBank", "test", now));
        db.WhatsAppMessages.Add(WhatsAppMessage.CreateOutbound(null, mine.GuardianId, null, "Sadece benim bildirimin", null, now));
        db.WhatsAppMessages.Add(WhatsAppMessage.CreateOutbound(null, someoneElses.GuardianId, null, "Başka velinin bildirimi", null, now));
        var ownLesson = await db.Lessons.SingleAsync(lesson => lesson.Id == mine.LessonId);
        var otherLesson = await db.Lessons.SingleAsync(lesson => lesson.Id == someoneElses.LessonId);
        var ownNote = LessonNote.Create(
            ownLesson.Id, ownLesson.TeacherId, "Gam", "VELİYE_SIZMAMASI_GEREKEN_HAM_NOT", "15 dakika", "Tempo", "Minuet", 3, now);
        ownNote.SetParentCommentDraft("Sadece benim onaylı gelişim yorumum", now);
        ownNote.ApproveParentComment(ownLesson.TeacherId, now);
        db.LessonNotes.Add(ownNote);
        db.LessonNotes.Add(LessonNote.Create(
            otherLesson.Id, otherLesson.TeacherId, null, "Başka öğrencinin gelişim notu", null, null, null, null, now));
        db.LessonAttendances.Add(LessonAttendance.Create(
            ownLesson.Id, AttendanceStatus.Present, ownLesson.TeacherId, null, now));
        await db.SaveChangesAsync();

        using var guardianClient = await LoginAsGuardianAsync(_factory, mine.GuardianPhone);

        var billing = await (await guardianClient.GetAsync("/api/guardian/me/billing"))
            .Content.ReadFromJsonAsync<GuardianPortalData.GuardianBillingResponse>(TestJson.Options);
        Assert.NotNull(billing);
        Assert.Contains(billing!.Enrollments, enrollment => enrollment.StudentId == mine.StudentId);
        Assert.DoesNotContain(billing.Enrollments, enrollment => enrollment.StudentId == someoneElses.StudentId);
        Assert.Equal("TR000000000000000000000001", billing.VirtualIban!.Iban);

        var messages = await (await guardianClient.GetAsync("/api/guardian/me/messages"))
            .Content.ReadFromJsonAsync<List<GuardianPortalData.GuardianMessageResponse>>(TestJson.Options);
        Assert.Contains(messages!, message => message.Body == "Sadece benim bildirimin");
        Assert.DoesNotContain(messages!, message => message.Body == "Başka velinin bildirimi");

        var progressResponse = await guardianClient.GetAsync($"/api/guardian/me/students/{mine.StudentId}/progress");
        Assert.Equal(HttpStatusCode.OK, progressResponse.StatusCode);
        var rawProgressJson = await progressResponse.Content.ReadAsStringAsync();
        Assert.DoesNotContain("VELİYE_SIZMAMASI_GEREKEN_HAM_NOT", rawProgressJson);
        var progress = (await progressResponse.Content.ReadFromJsonAsync<GuardianPortalData.GuardianProgressResponse>(TestJson.Options))!;
        Assert.Equal(mine.StudentId, progress.StudentId);
        Assert.Equal(1, progress.PresentCount);
        Assert.Equal(0, progress.AbsentCount);
        Assert.Equal(0, progress.ExcusedCount);
        Assert.Contains(progress.Entries, entry => entry.ParentComment == "Sadece benim onaylı gelişim yorumum" && entry.PieceDifficulty == 3);
        Assert.DoesNotContain(progress.Entries, entry => entry.ParentComment == "Başka öğrencinin gelişim notu");

        var forbiddenProgress = await guardianClient.GetAsync(
            $"/api/guardian/me/students/{someoneElses.StudentId}/progress");
        Assert.Equal(HttpStatusCode.Forbidden, forbiddenProgress.StatusCode);
    }

    [Fact]
    public async Task Guardian_practice_journal_is_validated_approved_and_object_scoped()
    {
        var admin = await CreateAdminClientAsync();
        var mine = await SeedLessonAsync(admin, "journal-own");
        var someoneElses = await SeedLessonAsync(admin, "journal-other");
        using var guardianClient = await LoginAsGuardianAsync(_factory, mine.GuardianPhone);
        var today = DateOnly.FromDateTime(DateTime.UtcNow);

        var createdResponse = await guardianClient.PostAsJsonAsync(
            $"/api/guardian/me/students/{mine.StudentId}/practice-journal",
            new PracticeJournal.Request(today, 35, "Gam ve metronom", "80 BPM"));

        Assert.Equal(HttpStatusCode.Created, createdResponse.StatusCode);
        var created = (await createdResponse.Content.ReadFromJsonAsync<PracticeJournal.EntryResponse>(TestJson.Options))!;
        Assert.True(created.ParentApproved);
        Assert.Equal(35, created.DurationMinutes);

        var journal = await guardianClient.GetFromJsonAsync<PracticeJournal.JournalResponse>(
            $"/api/guardian/me/students/{mine.StudentId}/practice-journal", TestJson.Options);
        Assert.Contains(journal!.Entries, item => item.Id == created.Id);
        Assert.Contains("İlk adım", journal.Badges);

        var invalidDuration = await guardianClient.PostAsJsonAsync(
            $"/api/guardian/me/students/{mine.StudentId}/practice-journal",
            new PracticeJournal.Request(today, 0, "Geçersiz", null));
        var forbiddenOtherStudent = await guardianClient.GetAsync(
            $"/api/guardian/me/students/{someoneElses.StudentId}/practice-journal");

        Assert.Equal(HttpStatusCode.BadRequest, invalidDuration.StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, forbiddenOtherStudent.StatusCode);

        await using var db = await _factory.CreateDbContextAsync();
        Assert.True(await db.AuditLogs.AnyAsync(item => item.Action == "practice_journal.created" && item.EntityId == created.Id));
    }

    [Fact]
    public async Task Due_instrument_maintenance_schedules_only_consent_eligible_guardians_and_advances_period()
    {
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLessonAsync(admin, "maintenance");
        // Bakım hatırlatması yalnızca bildirim onayı açık veliye gider.
        await using (var consentDb = await _factory.CreateDbContextAsync())
        {
            var guardian = await consentDb.Guardians.SingleAsync(item => item.Id == seeded.GuardianId);
            guardian.SetNotificationConsent(true, DateTimeOffset.UtcNow);
            await consentDb.SaveChangesAsync();
        }
        var instruments = await admin.GetFromJsonAsync<List<Instruments.InstrumentResponse>>("/api/instruments", TestJson.Options);
        var piano = instruments!.Single(item => item.Code == "PIANO");

        var saveResponse = await admin.PutAsJsonAsync(
            $"/api/instruments/{piano.Id}/maintenance-setting",
            new InstrumentMaintenance.UpsertRequest(
                "Piyano akordu", 180, true, MaintenanceNotificationPreference.WhatsApp, DateTimeOffset.UtcNow.AddMinutes(-5)));
        Assert.Equal(HttpStatusCode.OK, saveResponse.StatusCode);

        var runResponse = await admin.PostAsync("/api/instrument-maintenance-settings/run-due", null);
        Assert.Equal(HttpStatusCode.OK, runResponse.StatusCode);

        await using var db = await _factory.CreateDbContextAsync();
        var reminder = await db.InstrumentMaintenanceReminders
            .SingleOrDefaultAsync(item => item.GuardianId == seeded.GuardianId);
        Assert.NotNull(reminder);
        Assert.True(await db.NotificationJobs.AnyAsync(job =>
            job.Type == NotificationJobType.InstrumentMaintenance && job.ReferenceId == reminder.Id));
        var setting = await db.InstrumentMaintenanceSettings.SingleAsync(item => item.InstrumentId == piano.Id);
        Assert.True(setting.NextReminderAt > DateTimeOffset.UtcNow);
    }

    [Fact]
    public async Task Wrong_otp_code_is_rejected()
    {
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLessonAsync(admin, "gp3");

        var client = _factory.CreateClient();
        await client.PostAsJsonAsync("/api/guardian/otp/request", new GuardianAuth.RequestOtpRequest(seeded.GuardianPhone));

        var badVerify = await client.PostAsJsonAsync(
            "/api/guardian/otp/verify", new GuardianAuth.VerifyOtpRequest(seeded.GuardianPhone, "000000"));
        Assert.Equal(HttpStatusCode.Unauthorized, badVerify.StatusCode);

        var me = await client.GetAsync("/api/guardian/me");
        Assert.Equal(HttpStatusCode.Unauthorized, me.StatusCode);
    }
}
