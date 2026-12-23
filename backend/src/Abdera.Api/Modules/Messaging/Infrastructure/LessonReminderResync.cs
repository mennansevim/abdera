using System.Text.Json;
using Abdera.Api.Modules.Auth.Domain;
using Abdera.Api.Modules.Messaging.Domain;
using Abdera.Api.Modules.Messaging.Features;
using Abdera.Api.Shared;
using Microsoft.EntityFrameworkCore;

namespace Abdera.Api.Modules.Messaging.Infrastructure;

// Tek seferlik eşitleme: aylar öncesinden kurulmuş hatırlatmaları güncel ayara ve velinin güncel
// numarasına getirir. İlk koşusu hafta sonu saati içindi (2026-12-23, docs/10-decisions.md BA8); yeni
// işaretle bir kez daha koşar, çünkü numarası sonradan düzeltilen velilerin hatırlatmaları eski
// numarada kalmıştı (BH2). Açılışta, gönderici başlamadan çalışır; bitince
// audit_log'a işaret düşer ve bir daha çalışmaz (SiblingDuesRepriceBackfill ile aynı desen).
public static class LessonReminderResync
{
    public const string MarkerAction = "maintenance.lesson_reminders_phone_resync";

    public static async Task RunOnceAsync(IServiceProvider services)
    {
        using var scope = services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AbderaDbContext>();
        var clock = scope.ServiceProvider.GetRequiredService<IClock>();
        var scheduler = scope.ServiceProvider.GetRequiredService<INotificationScheduler>();
        var logger = scope.ServiceProvider.GetRequiredService<ILogger<Program>>();

        try
        {
            if (await db.AuditLogs.AnyAsync(log => log.Action == MarkerAction)) return;

            await scheduler.SyncLessonRemindersAsync(await NotificationAutomationSettings.GetCurrentAsync(db));
            var changed = db.ChangeTracker.Entries<NotificationJob>().Count(entry => entry.State != EntityState.Unchanged);
            db.AuditLogs.Add(AuditLog.Record(
                null, MarkerAction, nameof(NotificationJob), Guid.Empty, clock.UtcNow,
                afterJson: JsonSerializer.Serialize(new { changedReminders = changed })));
            await db.SaveChangesAsync();

            logger.LogInformation("Ders hatırlatmaları eşitlendi: {Count} kayıt.", changed);
        }
        catch (Exception exception)
        {
            // Eşitleme açılışı düşürmemeli; işaret yazılmadığı için bir sonraki açılışta yeniden dener.
            logger.LogError(exception, "Ders hatırlatmaları eşitlenemedi.");
        }
    }
}
