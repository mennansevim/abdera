using System.Security.Claims;
using System.Text.Json;
using Abdera.Api.Modules.Auth.Domain;
using Abdera.Api.Modules.Messaging.Domain;
using Abdera.Api.Modules.Messaging.Infrastructure;
using Abdera.Api.Shared;
using Microsoft.EntityFrameworkCore;

namespace Abdera.Api.Modules.Messaging.Features;

// Panelden "bu numaraya deneme mesajı gönder": bir şablonun alıcının telefonunda nasıl göründüğünü
// ve WhatsApp entegrasyonunun (jeton, numara kimliği, şablon onayı, düğmelerin geri dönüşü) gerçekten
// çalıştığını bir veliye yazmadan görmek için (docs/10-decisions.md AO). Yalnızca Admin; şablon
// yalnızca katalogdan seçilir, değişkenler örnek değerlerle (panelde değiştirilebilir) doldurulur.
// Her gönderim audit_log'a yazılır (numaranın yalnızca son 4 hanesi) ve yönetici başına 10 dakikada
// 5 deneme ile sınırlıdır.
public static class TestMessage
{
    private const string AuditAction = "whatsapp.test_message";
    public const int MaxAttempts = 5;
    public static readonly TimeSpan Window = TimeSpan.FromMinutes(10);
    private const int MaxValueLength = 200;

    // TemplateName boşsa karşılama şablonu (eski "WhatsApp'ı dene" davranışı).
    public record Request(string? PhoneNumber, string? TemplateName = null, Dictionary<string, string>? Values = null);

    public record Response(bool Success, string Provider, string? MessageId, string? Error, string TemplateName, int RemainingAttempts);

    public static void MapTestMessage(this IEndpointRouteBuilder app)
    {
        app.MapPost("/api/whatsapp/test-message", SendAsync).RequireAuthorization(AuthorizationPolicies.AdminOnly);
    }

    public static async Task<int> RemainingAttemptsAsync(AbderaDbContext db, Guid actorId, DateTimeOffset now, CancellationToken cancellationToken)
    {
        var since = now - Window;
        var recent = await db.AuditLogs.CountAsync(
            a => a.ActorUserId == actorId && a.Action == AuditAction && a.CreatedAt >= since, cancellationToken);
        return Math.Max(0, MaxAttempts - recent);
    }

    private static async Task<IResult> SendAsync(
        Request request, ClaimsPrincipal principal, AbderaDbContext db, IClock clock, IConfiguration config,
        WhatsAppTestSender sender, CancellationToken cancellationToken)
    {
        var errors = new Dictionary<string, string[]>();
        string phone = "";
        try
        {
            phone = PhoneNumberNormalizer.Normalize(request.PhoneNumber);
        }
        catch (ArgumentException ex)
        {
            errors["phoneNumber"] = [ex.Message];
        }

        // Deneme onay kapısını atlar; ama bildirimi kapatmış (ya da "dur" demiş) bir veliye
        // panelden serbestçe doldurulmuş şablon gitmesin (A8 opt-out sözü).
        if (phone.Length > 0 && await db.Guardians.AsNoTracking().AnyAsync(
                guardian => guardian.PhoneNumber == phone && !guardian.NotificationConsent, cancellationToken))
        {
            errors["phoneNumber"] = ["Bu numara WhatsApp bildirimini kapatmış bir veliye ait; deneme gönderilmez."];
        }

        var templateName = string.IsNullOrWhiteSpace(request.TemplateName) ? WhatsAppTemplateNames.GuardianWelcome : request.TemplateName.Trim();
        var entry = WhatsAppTemplateCatalog.Find(templateName);
        var template = entry is null
            ? null
            : await db.MessageTemplates.AsNoTracking().SingleOrDefaultAsync(t => t.Name == entry.Name && t.IsActive, cancellationToken);
        if (template is null) errors["templateName"] = ["Bu şablon deneme için seçilemez."];

        // Örnek değerler, panelde değiştirilenlerle ezilir; katalogda olmayan anahtar yok sayılır.
        var values = new Dictionary<string, string>(entry?.SampleValues ?? new Dictionary<string, string>());
        foreach (var (key, value) in request.Values ?? [])
        {
            if (!values.ContainsKey(key)) continue;
            var trimmed = (value ?? "").Trim();
            // Meta değişkende satır sonu, sekme ve 4+ ardışık boşluğu reddeder; boş değişkeni de.
            if (trimmed.Length == 0 || trimmed.Length > MaxValueLength || trimmed.IndexOfAny(['\n', '\r', '\t']) >= 0 || trimmed.Contains("    "))
            {
                errors[$"values.{key}"] = [$"{WhatsAppTemplateCatalog.VariableLabel(key)}: boş olamaz, tek satır ve en fazla {MaxValueLength} karakter olmalı."];
                continue;
            }
            values[key] = trimmed;
        }

        if (errors.Count > 0) throw new ValidationFailedException(errors);

        var parameters = template!.OrderParameters(values, out var missing);
        if (missing.Count > 0)
        {
            // Katalog ile şablon gövdesi ayrışmış - WhatsAppTemplateCatalogTests bunu yakalamalı.
            throw new ValidationFailedException(new Dictionary<string, string[]>
            {
                ["templateName"] = [$"Şablonun şu değişkenlerine örnek değer yok: {string.Join(", ", missing)}."],
            });
        }

        var now = clock.UtcNow;
        var actorId = AuthContext.GetUserId(principal);
        var remaining = await RemainingAttemptsAsync(db, actorId, now, cancellationToken);
        if (remaining == 0)
        {
            return Results.Problem(
                title: "Çok fazla deneme",
                detail: $"10 dakika içinde en fazla {MaxAttempts} deneme mesajı gönderilebilir.",
                statusCode: StatusCodes.Status429TooManyRequests);
        }

        var result = await sender.SendAsync(phone, template.Name, parameters, entry!.Buttons.Count, cancellationToken);

        db.AuditLogs.Add(AuditLog.Record(
            actorId, AuditAction, "WhatsAppTestMessage", actorId, now,
            afterJson: JsonSerializer.Serialize(new { template = template.Name, phoneEnding = phone[^4..], success = result.Success, error = result.Error })));
        await db.SaveChangesAsync(cancellationToken);

        return Results.Ok(new Response(
            result.Success, config["WhatsApp:Provider"] ?? "Fake", result.ProviderMessageId, result.Error, template.Name, remaining - 1));
    }
}
