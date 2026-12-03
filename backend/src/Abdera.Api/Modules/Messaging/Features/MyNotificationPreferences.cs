using System.Security.Claims;
using Abdera.Api.Modules.Auth.Domain;
using Abdera.Api.Modules.Messaging.Domain;
using Abdera.Api.Shared;
using Microsoft.EntityFrameworkCore;

namespace Abdera.Api.Modules.Messaging.Features;

// "Bildirimlerim" ekranı (docs/10-decisions.md AN) - kullanıcı isteği: "hangi bildirimleri almak
// istiyorsa bunu bildirimlerim sayfasında yönetebilmeli öğretmen ya da yönetici." Uç yalnızca
// oturumdaki kullanıcının kendi tercihini okur/yazar; URL'de kullanıcı id'si yok.
//
// Numara: yönetici kendi numarasını buradan yazar (users.phone_number). Öğretmenin numarası
// künyesindedir ve onu yönetici girer (AK2) - öğretmen burada yalnızca görür.
public static class MyNotificationPreferences
{
    public record TopicPreference(StaffAlertTopic Topic, bool WhatsApp, bool Email, bool EmailAvailable);
    public record PreferencesResponse(string? PhoneNumber, bool PhoneEditable, List<TopicPreference> Topics);
    public record TopicUpdate(StaffAlertTopic Topic, bool WhatsApp, bool Email);
    // PhoneNumber: gönderilmezse dokunulmaz, boş metin siler (AK2 ile aynı sözleşme). Yalnızca yönetici.
    public record UpdateRequest(string? PhoneNumber, List<TopicUpdate>? Topics);

    public static void MapMyNotificationPreferences(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/me/notification-preferences").RequireAuthorization(AuthorizationPolicies.TeacherOrAdmin);
        group.MapGet("", GetAsync);
        group.MapPut("", UpdateAsync);
    }

    private static async Task<IResult> GetAsync(ClaimsPrincipal principal, AbderaDbContext db) =>
        Results.Ok(await BuildAsync(db, AuthContext.GetUserId(principal)));

    private static async Task<IResult> UpdateAsync(UpdateRequest request, ClaimsPrincipal principal, AbderaDbContext db, IClock clock)
    {
        var userId = AuthContext.GetUserId(principal);
        var user = await db.Users.SingleOrDefaultAsync(item => item.Id == userId)
            ?? throw new NotFoundException("Kullanıcı bulunamadı.");
        var now = clock.UtcNow;
        var before = await BuildAsync(db, userId);

        if (request.PhoneNumber is not null)
        {
            if (user.Role != UserRole.Admin)
                throw new ForbiddenException("Öğretmen numarasını okul yönetimi öğretmen künyesinden girer.");
            try
            {
                user.SetPhoneNumber(request.PhoneNumber, now);
            }
            catch (ArgumentException ex)
            {
                throw new ValidationFailedException(new Dictionary<string, string[]> { ["phoneNumber"] = [ex.Message] });
            }
        }

        var available = StaffAlertTopics.AvailableFor(user.Role);
        foreach (var update in request.Topics ?? [])
        {
            if (!available.Contains(update.Topic))
                throw new ValidationFailedException(new Dictionary<string, string[]> { ["topics"] = ["Bu bildirim türü hesabınız için yok."] });

            var existing = await db.StaffNotificationPreferences
                .SingleOrDefaultAsync(item => item.UserId == userId && item.Topic == update.Topic);
            if (existing is null)
                db.StaffNotificationPreferences.Add(StaffNotificationPreference.Create(userId, update.Topic, update.WhatsApp, update.Email, now));
            else
                existing.Update(update.WhatsApp, update.Email, now);
        }

        await db.SaveChangesAsync();
        var after = await BuildAsync(db, userId);

        // Personelin bildirim rızası - rıza değiştiren use-case'ler audit'e yazar (CLAUDE.md).
        // Numara loglanmaz; yalnızca var/yok bilgisi.
        db.AuditLogs.Add(AuditLog.Record(userId, "staff.notification_preferences_updated", nameof(User), userId, now,
            beforeJson: System.Text.Json.JsonSerializer.Serialize(new { hasPhone = before.PhoneNumber is not null, topics = AuditTopics(before) }),
            afterJson: System.Text.Json.JsonSerializer.Serialize(new { hasPhone = after.PhoneNumber is not null, topics = AuditTopics(after) })));
        await db.SaveChangesAsync();

        return Results.Ok(after);
    }

    private static object AuditTopics(PreferencesResponse response) =>
        response.Topics.Select(topic => new { topic = topic.Topic.ToString(), whatsApp = topic.WhatsApp, email = topic.Email }).ToList();

    private static async Task<PreferencesResponse> BuildAsync(AbderaDbContext db, Guid userId)
    {
        var user = await db.Users.AsNoTracking().SingleOrDefaultAsync(item => item.Id == userId)
            ?? throw new NotFoundException("Kullanıcı bulunamadı.");
        var phoneNumber = user.Role == UserRole.Admin
            ? user.PhoneNumber
            : await db.Teachers.AsNoTracking().Where(teacher => teacher.UserId == userId).Select(teacher => teacher.PhoneNumber).SingleOrDefaultAsync();

        var saved = await db.StaffNotificationPreferences.AsNoTracking()
            .Where(item => item.UserId == userId)
            .ToDictionaryAsync(item => item.Topic);

        var topics = StaffAlertTopics.AvailableFor(user.Role)
            .Select(topic => saved.TryGetValue(topic, out var preference)
                ? new TopicPreference(topic, preference.WhatsAppEnabled, preference.EmailEnabled, StaffAlertTopics.HasEmail(topic))
                : new TopicPreference(topic, StaffAlertTopics.DefaultWhatsApp(user.Role, topic), StaffAlertTopics.DefaultEmail(topic), StaffAlertTopics.HasEmail(topic)))
            .ToList();

        return new PreferencesResponse(phoneNumber, user.Role == UserRole.Admin, topics);
    }
}
