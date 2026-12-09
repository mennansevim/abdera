using Abdera.Api.Modules.Messaging.Features;
using Abdera.Api.Modules.Messaging.Infrastructure;

namespace Abdera.Api.Modules.Messaging;

public static class MessagingModule
{
    public static void AddMessagingModule(this IServiceCollection services)
    {
        services.AddScoped<INotificationScheduler, NotificationScheduler>();
        services.AddScoped<IStaffNotifier, StaffNotifier>();
        services.AddHostedService<NotificationDispatcher>();
    }

    public static void MapMessagingModule(this WebApplication app)
    {
        app.MapWebhooks();
        app.MapNotifications();
        app.MapWebhookEventLog();
        app.MapStaffNotifications();
        app.MapMyNotificationPreferences();
        app.MapAutomationSettings();
        app.MapTestMessage();
        app.MapWhatsAppTemplates();

        if (app.Environment.IsDevelopment())
        {
            app.MapDevWhatsAppSimulator();
        }
    }
}
