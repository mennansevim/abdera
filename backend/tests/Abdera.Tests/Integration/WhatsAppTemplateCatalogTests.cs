using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using Abdera.Api.Modules.Auth.Features;
using Abdera.Api.Modules.Messaging.Domain;
using Abdera.Api.Modules.Messaging.Features;
using Microsoft.EntityFrameworkCore;

namespace Abdera.Tests.Integration;

// docs/10-decisions.md AO - kullanıcı isteği: "wp mesajlarını test edebileceğim şablonları
// görebileceğim bir modül hazırla. kullanıcı hangi mesajı nasıl görecek ? ... oradan seçtiği
// telefon numarasına test mesajı da atabilsin".
public class WhatsAppTemplateCatalogTests : IClassFixture<AbderaWebApplicationFactory>
{
    private readonly AbderaWebApplicationFactory _factory;

    public WhatsAppTemplateCatalogTests(AbderaWebApplicationFactory factory)
    {
        _factory = factory;
    }

    private async Task<HttpClient> CreateAdminClientAsync()
    {
        var client = _factory.CreateClient();
        (await client.PostAsJsonAsync("/api/auth/login", new Login.Request("admin@test.local", "Test1234!"))).EnsureSuccessStatusCode();
        return client;
    }

    // Katalog ile message_templates ayrışırsa önizleme yanlış metin gösterir, deneme gönderimi
    // değişken eksik diye düşer: her aktif şablon katalogda, her yer tutucunun örneği var.
    [Fact]
    public async Task Catalog_and_template_bodies_stay_in_step()
    {
        await using var db = await _factory.CreateDbContextAsync();
        var templates = await db.MessageTemplates.AsNoTracking().Where(t => t.IsActive).ToListAsync();
        var catalogNames = WhatsAppTemplateCatalog.Entries.Select(e => e.Name).ToHashSet();

        Assert.DoesNotContain(templates, t => !catalogNames.Contains(t.Name));
        Assert.Subset(catalogNames, WhatsAppTemplateNames.StaffTemplates.ToHashSet());
        Assert.Contains(WhatsAppTemplateNames.GuardianWelcome, catalogNames);

        foreach (var entry in WhatsAppTemplateCatalog.Entries)
        {
            var template = Assert.Single(templates, t => t.Name == entry.Name);
            var ordered = template.OrderParameters(entry.SampleValues, out var missing);
            Assert.Empty(missing);
            // Gövdede geçmeyen örnek değer, panelde işe yaramaz bir kutu olurdu.
            Assert.Equal(entry.SampleValues.Keys.Order(), ordered.Keys.Order());
            Assert.DoesNotContain("{{", template.Render(entry.SampleValues));
        }
    }

    [Fact]
    public async Task Admin_sees_each_template_with_its_body_variables_and_buttons()
    {
        var anonymous = _factory.CreateClient();
        Assert.Equal(HttpStatusCode.Unauthorized, (await anonymous.GetAsync("/api/whatsapp/templates")).StatusCode);

        var admin = await CreateAdminClientAsync();
        var catalog = (await admin.GetFromJsonAsync<WhatsAppTemplates.CatalogResponse>("/api/whatsapp/templates", TestJson.Options))!;

        Assert.Equal(WhatsAppTemplateCatalog.Entries.Count, catalog.Templates.Count);
        Assert.All(catalog.Templates, template => Assert.False(string.IsNullOrWhiteSpace(template.Body)));

        var reminder = catalog.Templates.Single(t => t.Name == "lesson_reminder_rsvp");
        Assert.Equal(WhatsAppTemplateAudience.Guardian, reminder.Audience);
        Assert.Equal(["Geliyor", "Biraz gecikeceğiz", "Gelemiyor"], reminder.Buttons);
        Assert.Contains("bugün {{lesson_time}} saatinde.", reminder.Body);
        Assert.DoesNotContain("Hızlı yanıtlar", reminder.Body);
        // Değişkenler gövdedeki sırayla: Meta'nın {{1}}..{{5}}'i.
        Assert.Equal(["guardian_name", "student_name", "instrument", "lesson_time", "teacher_name"],
            reminder.Variables.Select(v => v.Name));

        var attendance = catalog.Templates.Single(t => t.Name == WhatsAppTemplateNames.StaffAttendanceCheck);
        Assert.Equal(WhatsAppTemplateAudience.Teacher, attendance.Audience);
        Assert.Equal(["Geldi", "Gelmedi"], attendance.Buttons);

        Assert.Equal("Aidat Hatırlatması", catalog.Templates.Single(t => t.Name == "payment_reminder").Header);
        Assert.Equal(TestMessage.MaxAttempts, catalog.MaxAttempts);
    }

    [Fact]
    public async Task Admin_sends_a_chosen_template_with_edited_values_and_invalid_input_is_rejected()
    {
        var admin = await CreateAdminClientAsync();

        var unknown = await admin.PostAsJsonAsync("/api/whatsapp/test-message",
            new TestMessage.Request("0533 111 22 33", "hello_world"));
        Assert.Equal(HttpStatusCode.BadRequest, unknown.StatusCode);

        var multiline = await admin.PostAsJsonAsync("/api/whatsapp/test-message",
            new TestMessage.Request("0533 111 22 33", WhatsAppTemplateNames.StaffAttendanceCheck,
                new Dictionary<string, string> { ["student_name"] = "Ali\nVeli" }));
        Assert.Equal(HttpStatusCode.BadRequest, multiline.StatusCode);

        var before = (await admin.GetFromJsonAsync<WhatsAppTemplates.CatalogResponse>("/api/whatsapp/templates", TestJson.Options))!;
        var ok = await admin.PostAsJsonAsync("/api/whatsapp/test-message",
            new TestMessage.Request("0533 111 22 33", WhatsAppTemplateNames.StaffAttendanceCheck,
                new Dictionary<string, string> { ["student_name"] = "Mert Demir", ["unknown_key"] = "yok sayılır" }));
        Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
        var body = (await ok.Content.ReadFromJsonAsync<TestMessage.Response>(TestJson.Options))!;
        Assert.True(body.Success);
        Assert.Equal(WhatsAppTemplateNames.StaffAttendanceCheck, body.TemplateName);
        Assert.Equal(before.RemainingAttempts - 1, body.RemainingAttempts);

        await using var db = await _factory.CreateDbContextAsync();
        var audit = await db.AuditLogs.AsNoTracking()
            .Where(a => a.Action == "whatsapp.test_message")
            .OrderByDescending(a => a.CreatedAt)
            .FirstAsync();
        Assert.Contains(WhatsAppTemplateNames.StaffAttendanceCheck, audit.AfterJson);
        Assert.Contains("2233", audit.AfterJson);
        Assert.DoesNotContain("533111", audit.AfterJson);
    }

    // Deneme onay kapısını atlar ama "dur" demiş / bildirimi kapalı veliye gitmez (A8).
    [Fact]
    public async Task Test_message_is_refused_for_a_guardian_who_turned_whatsapp_off()
    {
        await using (var db = await _factory.CreateDbContextAsync())
        {
            var guardian = Abdera.Api.Modules.People.Domain.Guardian.Create("Optout", "Veli", "0533 444 55 66", DateTimeOffset.UtcNow);
            guardian.SetNotificationConsent(false, DateTimeOffset.UtcNow);
            db.Guardians.Add(guardian);
            await db.SaveChangesAsync();
        }

        var admin = await CreateAdminClientAsync();
        var response = await admin.PostAsJsonAsync("/api/whatsapp/test-message",
            new TestMessage.Request("0533 444 55 66", "payment_reminder"));
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Contains("bildirimini kapatmış", await response.Content.ReadAsStringAsync());
    }

    // Deneme mesajının düğmesi gerçek bir derse bağlı değildir: basılınca olay işlenir, hiçbir
    // yoklama/katılım yazılmaz ("veli bulunamadı" ya da "imza doğrulanamadı" diye düşmez).
    [Fact]
    public async Task Tapping_a_test_message_button_is_acknowledged_and_changes_nothing()
    {
        await using var db = await _factory.CreateDbContextAsync();
        var attendanceBefore = await db.LessonAttendances.CountAsync();
        var rsvpBefore = await db.LessonRsvps.CountAsync();

        var messageId = $"wamid.template-test-{Guid.NewGuid():N}";
        var payload = System.Text.Json.JsonSerializer.Serialize(new
        {
            entry = new[]
            {
                new
                {
                    changes = new[]
                    {
                        new
                        {
                            value = new
                            {
                                messages = new[]
                                {
                                    new
                                    {
                                        id = messageId,
                                        from = "905339998877",
                                        type = "button",
                                        button = new { text = "Geldi", payload = WhatsAppTestButtonPayload.Value },
                                    },
                                },
                            },
                        },
                    },
                },
            },
        });
        var signature = "sha256=" + Convert.ToHexStringLower(
            HMACSHA256.HashData(Encoding.UTF8.GetBytes("test-webhook-app-secret"), Encoding.UTF8.GetBytes(payload)));
        var request = new HttpRequestMessage(HttpMethod.Post, "/api/webhooks/whatsapp")
        {
            Content = new StringContent(payload, Encoding.UTF8, "application/json"),
        };
        request.Headers.Add("X-Hub-Signature-256", signature);
        Assert.Equal(HttpStatusCode.OK, (await _factory.CreateClient().SendAsync(request)).StatusCode);

        var webhookEvent = await db.WhatsAppWebhookEvents.AsNoTracking().SingleAsync(e => e.ProviderEventId == messageId);
        Assert.Equal(WebhookEventStatus.Processed, webhookEvent.Status);
        Assert.Null(webhookEvent.ProcessingError);
        Assert.Equal(attendanceBefore, await db.LessonAttendances.CountAsync());
        Assert.Equal(rsvpBefore, await db.LessonRsvps.CountAsync());
    }
}
