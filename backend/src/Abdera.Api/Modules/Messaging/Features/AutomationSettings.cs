using System.Security.Claims;
using System.Text.Json;
using Abdera.Api.Modules.Auth.Domain;
using Abdera.Api.Modules.Messaging.Domain;
using Abdera.Api.Shared;
using Microsoft.EntityFrameworkCore;

namespace Abdera.Api.Modules.Messaging.Features;

// Faz 3 (docs/15-product-phases.md): Mesaj Merkezi'ndeki "Otomatik gönderim ayarları" panelini
// gerçek bir uç noktaya bağlar. Önceden bu panel tamamen yerel state'ti (bkz. git geçmişi) -
// artık kalıcı, admin-only ve ayar değiştiğinde bekleyen job'ları yeniden hesaplıyor.
public static class AutomationSettings
{
    public record AutomationSettingsResponse(
        int LessonReminderMinutesBefore, bool IsEnabled, bool AllowAttendingLateResponse, DateTimeOffset UpdatedAt,
        bool BeforeLessonReminderEnabled, bool SameDayReminderEnabled, TimeOnly SameDayReminderTime, TimeOnly WeekendReminderTime);

    // Hatırlatma alanları gönderilmezse değişmez (docs/10-decisions.md BA).
    public record UpdateRequest(
        int LessonReminderMinutesBefore, bool IsEnabled, bool AllowAttendingLateResponse,
        bool? BeforeLessonReminderEnabled = null, bool? SameDayReminderEnabled = null, TimeOnly? SameDayReminderTime = null,
        TimeOnly? WeekendReminderTime = null);

    public static void MapAutomationSettings(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/notification-automation-settings").RequireAuthorization(AuthorizationPolicies.AdminOnly);
        group.MapGet("", GetAsync);
        group.MapPut("", UpdateAsync);
    }

    private static async Task<IResult> GetAsync(AbderaDbContext db)
    {
        var settings = await NotificationAutomationSettings.GetCurrentAsync(db);
        return Results.Ok(ToResponse(settings));
    }

    private static async Task<IResult> UpdateAsync(UpdateRequest request, ClaimsPrincipal principal, AbderaDbContext db, IClock clock,
        INotificationScheduler scheduler)
    {
        var now = clock.UtcNow;
        var actorId = AuthContext.GetUserId(principal);

        var settings = await db.NotificationAutomationSettings.SingleOrDefaultAsync(s => s.Id == NotificationAutomationSettings.SingletonId);
        var isNew = settings is null;
        settings ??= NotificationAutomationSettings.CreateDefault(now);
        if (isNew) db.NotificationAutomationSettings.Add(settings);

        var before = Snapshot(settings);
        settings.Update(
            request.LessonReminderMinutesBefore, request.IsEnabled, request.AllowAttendingLateResponse, actorId, now,
            request.BeforeLessonReminderEnabled, request.SameDayReminderEnabled, request.SameDayReminderTime,
            request.WeekendReminderTime);
        var after = Snapshot(settings);

        // Henüz gönderilmemiş hatırlatmalar yeni ayara eşitlenir; gönderilmiş olana dokunulmaz.
        if (before with { AllowAttendingLate = after.AllowAttendingLate } != after)
            await scheduler.SyncLessonRemindersAsync(settings);

        db.AuditLogs.Add(AuditLog.Record(actorId, "notification_automation_settings.updated", nameof(NotificationAutomationSettings), settings.Id, now,
            beforeJson: JsonSerializer.Serialize(before, JsonSerializerOptions.Web),
            afterJson: JsonSerializer.Serialize(after, JsonSerializerOptions.Web)));

        await db.SaveChangesAsync();

        return Results.Ok(ToResponse(settings));
    }

    private record AuditSnapshot(
        int MinutesBefore, bool IsEnabled, bool AllowAttendingLate, bool BeforeLessonEnabled, bool SameDayEnabled, TimeOnly SameDayTime,
        TimeOnly WeekendTime);

    private static AuditSnapshot Snapshot(NotificationAutomationSettings settings) => new(
        settings.LessonReminderMinutesBefore, settings.IsEnabled, settings.AllowAttendingLateResponse,
        settings.BeforeLessonReminderEnabled, settings.SameDayReminderEnabled, settings.SameDayReminderTime,
        settings.WeekendReminderTime);

    private static AutomationSettingsResponse ToResponse(NotificationAutomationSettings settings) => new(
        settings.LessonReminderMinutesBefore, settings.IsEnabled, settings.AllowAttendingLateResponse, settings.UpdatedAt,
        settings.BeforeLessonReminderEnabled, settings.SameDayReminderEnabled, settings.SameDayReminderTime,
        settings.WeekendReminderTime);
}
