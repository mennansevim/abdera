using System.Security.Claims;
using System.Text.Json;
using Abdera.Api.Modules.Auth.Domain;
using Abdera.Api.Modules.People.Features;
using Abdera.Api.Modules.Recap.Domain;
using Abdera.Api.Shared;
using Microsoft.EntityFrameworkCore;

namespace Abdera.Api.Modules.Recap.Features;

// Yıl özetinin veliye açılması (docs/10-decisions.md BL4): yönetici bir dönemi açana kadar hiçbir veli
// özet görmez. Veli yalnızca kendi çocuğunun, yalnızca açılmış dönemini okur.
public static class GuardianRecap
{
    public record PublishedPeriod(string? Period);

    // StudentIds: o dönemde derse gelmiş çocuklar. Boş özet açacak çocuk listede yoktur.
    public record AvailableResponse(string? Period, IReadOnlyList<Guid> StudentIds);

    public static void MapGuardianRecap(this IEndpointRouteBuilder app)
    {
        var admin = app.MapGroup("/api/recap/guardian-period").RequireAuthorization(AuthorizationPolicies.AdminOnly);
        admin.MapGet("", GetPeriodAsync);
        admin.MapPut("", SetPeriodAsync);

        var guardian = app.MapGroup("/api/guardian/me").RequireAuthorization(AuthorizationPolicies.GuardianOnly);
        guardian.MapGet("/recap", AvailableAsync);
        guardian.MapGet("/students/{studentId:guid}/recap", GetStudentAsync);
    }

    private static async Task<IResult> GetPeriodAsync(AbderaDbContext db) =>
        Results.Ok(new PublishedPeriod(await RecapSettings.PublishedPeriodAsync(db)));

    private static async Task<IResult> SetPeriodAsync(
        PublishedPeriod request, ClaimsPrincipal principal, AbderaDbContext db, IClock clock)
    {
        var period = request.Period is null ? null : RecapPeriod.Parse(request.Period).Key;
        var now = clock.UtcNow;
        var actorId = AuthContext.GetUserId(principal);
        var settings = await db.RecapSettings.SingleOrDefaultAsync(item => item.Id == RecapSettings.SingletonId);
        var before = settings?.GuardianPeriod;
        if (before == period) return Results.Ok(new PublishedPeriod(period));
        if (settings is null)
        {
            settings = RecapSettings.Create(now);
            db.RecapSettings.Add(settings);
        }
        settings.SetGuardianPeriod(period, actorId, now);
        db.AuditLogs.Add(AuditLog.Record(
            actorId, "recap.guardian_period_changed", nameof(RecapSettings), settings.Id, now,
            beforeJson: JsonSerializer.Serialize(new { period = before }), afterJson: JsonSerializer.Serialize(new { period })));
        await db.SaveChangesAsync();
        return Results.Ok(new PublishedPeriod(period));
    }

    private static async Task<IResult> AvailableAsync(
        ClaimsPrincipal principal, AbderaDbContext db, IClock clock, CancellationToken cancellationToken)
    {
        var published = await RecapSettings.PublishedPeriodAsync(db);
        if (published is null) return Results.Ok(new AvailableResponse(null, []));

        var guardianId = AuthContext.GetUserId(principal);
        var studentIds = await db.StudentGuardians.AsNoTracking().Where(link => link.GuardianId == guardianId)
            .Select(link => link.StudentId).Distinct().ToListAsync(cancellationToken);
        return Results.Ok(new AvailableResponse(
            published, await Recap.WithLessonsAsync(studentIds, RecapPeriod.Parse(published), db, clock, cancellationToken)));
    }

    private static async Task<IResult> GetStudentAsync(
        Guid studentId, ClaimsPrincipal principal, AbderaDbContext db, IClock clock, CancellationToken cancellationToken)
    {
        await GuardianPortal.EnsureOwnsStudentAsync(AuthContext.GetUserId(principal), studentId, db);
        var published = await RecapSettings.PublishedPeriodAsync(db)
            ?? throw new NotFoundException("Yıl özeti henüz paylaşılmadı.");
        return Results.Ok(await Recap.BuildStudentAsync(studentId, RecapPeriod.Parse(published), db, clock, cancellationToken));
    }
}
