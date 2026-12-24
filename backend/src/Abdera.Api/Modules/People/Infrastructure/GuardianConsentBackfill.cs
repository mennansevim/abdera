using System.Text.Json;
using Abdera.Api.Modules.Auth.Domain;
using Abdera.Api.Modules.Messaging.Features;
using Abdera.Api.Modules.People.Domain;
using Abdera.Api.Shared;
using Microsoft.EntityFrameworkCore;

namespace Abdera.Api.Modules.People.Infrastructure;

// Tek seferlik (docs/10-decisions.md BJ2, kullanıcı isteği): bildirimi kapalı duran mevcut veliler
// açılır ve gelecekteki dersleri için hatırlatma kurulur. Birinin bilerek kapattığı veli açılmaz:
// "dur" yazan ya da yöneticinin künyeden kapattığı.
//
// Açılışta bir kez çalışır: bitince audit_log'a işaret satırı düşer, işaret varsa çalışmaz. İşaret
// olmasa sonradan kapatılan veliler her yeniden başlatmada geri açılabilirdi.
public static class GuardianConsentBackfill
{
    public const string MarkerAction = "maintenance.guardian_consent_opened";

    public static async Task RunOnceAsync(WebApplication app)
    {
        using var scope = app.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AbderaDbContext>();
        var clock = scope.ServiceProvider.GetRequiredService<IClock>();
        var scheduler = scope.ServiceProvider.GetRequiredService<INotificationScheduler>();
        var logger = scope.ServiceProvider.GetRequiredService<ILogger<Program>>();

        try
        {
            if (await db.AuditLogs.AnyAsync(log => log.Action == MarkerAction)) return;

            // Tek SaveChanges: açılan onaylar, hatırlatmalar ve işaret birlikte yazılır.
            var opened = await OpenAllAsync(db, clock, scheduler);
            db.AuditLogs.Add(AuditLog.Record(
                null, MarkerAction, nameof(Guardian), Guid.Empty, clock.UtcNow,
                afterJson: JsonSerializer.Serialize(new { openedGuardians = opened })));
            await db.SaveChangesAsync();

            logger.LogInformation("Veli bildirimleri: {Count} velinin WhatsApp bildirimi açıldı.", opened);
        }
        catch (Exception exception)
        {
            // Açılışı düşürmemeli; işaret yazılmadığı için bir sonraki açılışta yeniden dener.
            logger.LogError(exception, "Veli bildirimleri açılamadı.");
        }
    }

    // Çağıran SaveChanges'i yapar. Dönen değer: bildirimi açılan veli sayısı.
    public static async Task<int> OpenAllAsync(AbderaDbContext db, IClock clock, INotificationScheduler scheduler)
    {
        var now = clock.UtcNow;
        // Onay değişikliğinin actor'ı doluysa bir yönetici karar vermiştir; veli hâlâ kapalı
        // olduğuna göre son kararı kapatmaktı. Sistemin toplu kapatması (R1) actor'sızdır.
        var guardians = await db.Guardians
            .Where(guardian => !guardian.NotificationConsent)
            .Where(guardian => !db.AuditLogs.Any(log => log.EntityId == guardian.Id &&
                (log.Action == "guardian.opted_out" ||
                 (log.Action == "guardian.notification_consent_changed" && log.ActorUserId != null))))
            .ToListAsync();

        foreach (var guardian in guardians)
        {
            guardian.SetNotificationConsent(true, now);
            await scheduler.ScheduleUpcomingLessonRemindersAsync(guardian.Id);
            db.AuditLogs.Add(AuditLog.Record(
                null, "guardian.notification_consent_changed", nameof(Guardian), guardian.Id, now,
                beforeJson: JsonSerializer.Serialize(new { notificationConsent = false }),
                afterJson: JsonSerializer.Serialize(new { notificationConsent = true, source = "backfill" })));
        }

        return guardians.Count;
    }
}
