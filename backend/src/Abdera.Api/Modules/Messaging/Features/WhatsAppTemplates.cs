using System.Security.Claims;
using Abdera.Api.Modules.Auth.Domain;
using Abdera.Api.Modules.Messaging.Domain;
using Abdera.Api.Modules.People.Domain;
using Abdera.Api.Shared;
using Microsoft.EntityFrameworkCore;

namespace Abdera.Api.Modules.Messaging.Features;

// Mesaj Merkezi > Şablonlar (docs/10-decisions.md AO): her WhatsApp şablonunun kime, ne zaman
// gittiği ve alıcının telefonunda nasıl göründüğü. Gövde message_templates'ten (Meta'daki onaylı
// metin), başlık/düğme/örnek değerler WhatsAppTemplateCatalog'dan gelir. Deneme gönderimi için
// hazır numara seçenekleri yalnızca personeldir (öğretmen künyesi, yöneticinin kendi numarası):
// deneme onay kapısını atladığı için veli numarası listelenmez.
public static class WhatsAppTemplates
{
    public record VariableResponse(string Name, string Label, string Sample);

    public record TemplateResponse(
        string Name,
        string Title,
        WhatsAppTemplateAudience Audience,
        string WhenSent,
        string? Header,
        string? Body,
        IReadOnlyList<string> Buttons,
        IReadOnlyList<VariableResponse> Variables);

    public record PhoneOption(string Label, string PhoneNumber);

    public record CatalogResponse(
        string Provider,
        IReadOnlyList<TemplateResponse> Templates,
        IReadOnlyList<PhoneOption> PhoneOptions,
        int RemainingAttempts,
        int MaxAttempts,
        int WindowMinutes);

    public static void MapWhatsAppTemplates(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/whatsapp/templates", GetAsync).RequireAuthorization(AuthorizationPolicies.AdminOnly);
    }

    private static async Task<IResult> GetAsync(
        ClaimsPrincipal principal, AbderaDbContext db, IClock clock, IConfiguration config, CancellationToken cancellationToken)
    {
        var names = WhatsAppTemplateCatalog.Entries.Select(entry => entry.Name).ToList();
        var bodies = await db.MessageTemplates.AsNoTracking()
            .Where(template => names.Contains(template.Name) && template.IsActive)
            .ToDictionaryAsync(template => template.Name, cancellationToken);

        var templates = WhatsAppTemplateCatalog.Entries.Select(entry =>
        {
            // Değişkenler gövdedeki sırayla (Meta'nın {{1}}, {{2}}... sırası).
            var order = bodies.TryGetValue(entry.Name, out var template)
                ? template.OrderParameters(entry.SampleValues, out _).Keys
                : entry.SampleValues.Keys;
            return new TemplateResponse(
                entry.Name, entry.Title, entry.Audience, entry.WhenSent, entry.Header, template?.Body, entry.Buttons,
                order.Select(name => new VariableResponse(name, WhatsAppTemplateCatalog.VariableLabel(name), entry.SampleValues[name])).ToList());
        }).ToList();

        var actorId = AuthContext.GetUserId(principal);
        var admins = await db.Users.AsNoTracking()
            .Where(user => user.IsActive && user.Role == UserRole.Admin && user.PhoneNumber != null)
            .Select(user => new { user.Id, user.DisplayName, user.Email, user.PhoneNumber })
            .ToListAsync(cancellationToken);
        var teachers = await db.Teachers.AsNoTracking()
            .Where(teacher => teacher.Status == TeacherStatus.Active && teacher.PhoneNumber != null)
            .Select(teacher => new { teacher.FirstName, teacher.LastName, teacher.PhoneNumber })
            .ToListAsync(cancellationToken);

        var phoneOptions = admins
            .OrderByDescending(admin => admin.Id == actorId)
            .Select(admin => new PhoneOption(
                $"{(string.IsNullOrWhiteSpace(admin.DisplayName) ? admin.Email : admin.DisplayName)}{(admin.Id == actorId ? " (sen)" : "")} · yönetici",
                admin.PhoneNumber!))
            .Concat(teachers
                .OrderBy(teacher => teacher.FirstName).ThenBy(teacher => teacher.LastName)
                .Select(teacher => new PhoneOption($"{teacher.FirstName} {teacher.LastName} · öğretmen", teacher.PhoneNumber!)))
            .ToList();

        var remaining = await TestMessage.RemainingAttemptsAsync(db, actorId, clock.UtcNow, cancellationToken);
        return Results.Ok(new CatalogResponse(
            config["WhatsApp:Provider"] ?? "Fake", templates, phoneOptions,
            remaining, TestMessage.MaxAttempts, (int)TestMessage.Window.TotalMinutes));
    }
}
