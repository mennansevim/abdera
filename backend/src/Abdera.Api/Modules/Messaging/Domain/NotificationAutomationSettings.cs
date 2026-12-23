using Abdera.Api.Shared;
using Microsoft.EntityFrameworkCore;

namespace Abdera.Api.Modules.Messaging.Domain;

// Faz 3 (docs/15-product-phases.md): admin panelden değiştirilebilir tek satırlık kurum ayarı -
// ders hatırlatmasının kaç dakika önce gideceği, otomasyonun açık/kapalı olduğu ve üçüncü RSVP
// seçeneğinin (AttendingLate) aktif olup olmadığı. Önceden appsettings'ten sabit okunuyordu
// (Notifications:LessonReminderMinutesBefore) - admin arayüzden değiştirebilsin diye DB'ye taşındı.
// CLAUDE.md'nin Hangfire/Quartz yasağı nedeniyle mevcut INotificationScheduler/NotificationDispatcher
// (BackgroundService) mimarisi değişmedi, yalnızca bu ayarı okuyan bir kaynak eklendi.
public class NotificationAutomationSettings
{
    // Tek satırlık ayar - sabit bir id ile "singleton" davranışı sağlanıyor, ayrı bir
    // "tek satır var mı" kilitleme mekanizmasına gerek kalmıyor.
    public static readonly Guid SingletonId = Guid.Parse("00000000-0000-0000-0000-0000000000a5");
    private static readonly int[] AllowedMinutes = [60, 120, 180, 240];
    // Seçenekler ilk dersten önceye düşer: hafta içi ilk ders 14:00, hafta sonu 10:00 (BA8).
    private static readonly TimeOnly[] AllowedWeekdayTimes = [new(9, 0), new(10, 0), new(11, 0), new(12, 0)];
    private static readonly TimeOnly[] AllowedWeekendTimes = [new(8, 0), new(9, 0)];

    public Guid Id { get; private set; }
    public int LessonReminderMinutesBefore { get; private set; } = 60;
    // BA: iki hatırlatma ayrı ayrı açılır; zamanı LessonReminderPlan hesaplar.
    public bool BeforeLessonReminderEnabled { get; private set; } = true;
    public bool SameDayReminderEnabled { get; private set; }
    // SameDayReminderTime hafta içi, WeekendReminderTime cumartesi-pazar derslerinin saati.
    public TimeOnly SameDayReminderTime { get; private set; } = new(12, 0);
    public TimeOnly WeekendReminderTime { get; private set; } = new(9, 0);
    public bool IsEnabled { get; private set; } = true;
    public bool AllowAttendingLateResponse { get; private set; } = true;
    public Guid? UpdatedBy { get; private set; }
    public DateTimeOffset UpdatedAt { get; private set; }

    private NotificationAutomationSettings() { }

    public static NotificationAutomationSettings CreateDefault(DateTimeOffset now) => new()
    {
        Id = SingletonId,
        LessonReminderMinutesBefore = 60,
        IsEnabled = true,
        AllowAttendingLateResponse = true,
        UpdatedAt = now,
    };

    // DB'de hiç satır yoksa (henüz kimse ayarı değiştirmedi) varsayılan değerlerle geçici
    // (kalıcı olmayan) bir örnek döner - salt okuma amaçlı çağrılarda gereksiz bir Add/Save
    // tetiklemez. Yalnızca PUT ("Update") akışı gerçekten kalıcı hâle getirir.
    public static async Task<NotificationAutomationSettings> GetCurrentAsync(AbderaDbContext db) =>
        await db.NotificationAutomationSettings.SingleOrDefaultAsync(s => s.Id == SingletonId)
        ?? CreateDefault(DateTimeOffset.MinValue);

    // null gelen hatırlatma alanı değişmez (alanı bilmeyen eski istemci ayarı sıfırlamasın).
    public void Update(
        int lessonReminderMinutesBefore, bool isEnabled, bool allowAttendingLateResponse, Guid? updatedBy, DateTimeOffset now,
        bool? beforeLessonReminderEnabled = null, bool? sameDayReminderEnabled = null, TimeOnly? sameDayReminderTime = null,
        TimeOnly? weekendReminderTime = null)
    {
        var beforeLesson = beforeLessonReminderEnabled ?? BeforeLessonReminderEnabled;
        var sameDay = sameDayReminderEnabled ?? SameDayReminderEnabled;
        var sameDayTime = sameDayReminderTime ?? SameDayReminderTime;
        var weekendTime = weekendReminderTime ?? WeekendReminderTime;

        if (!AllowedMinutes.Contains(lessonReminderMinutesBefore))
        {
            throw new ValidationFailedException(new Dictionary<string, string[]>
            {
                ["lessonReminderMinutesBefore"] = ["Hatırlatma dersten 1, 2, 3 veya 4 saat önce olmalı."],
            });
        }

        if (!AllowedWeekdayTimes.Contains(sameDayTime))
        {
            throw new ValidationFailedException(new Dictionary<string, string[]>
            {
                ["sameDayReminderTime"] = ["Hafta içi hatırlatması 09:00, 10:00, 11:00 veya 12:00 olmalı."],
            });
        }

        if (!AllowedWeekendTimes.Contains(weekendTime))
        {
            throw new ValidationFailedException(new Dictionary<string, string[]>
            {
                ["weekendReminderTime"] = ["Hafta sonu hatırlatması 08:00 veya 09:00 olmalı."],
            });
        }

        if (isEnabled && !beforeLesson && !sameDay)
        {
            throw new ValidationFailedException(new Dictionary<string, string[]>
            {
                ["beforeLessonReminderEnabled"] = ["En az bir hatırlatma zamanı seçin ya da otomatik gönderimi kapatın."],
            });
        }

        LessonReminderMinutesBefore = lessonReminderMinutesBefore;
        BeforeLessonReminderEnabled = beforeLesson;
        SameDayReminderEnabled = sameDay;
        SameDayReminderTime = sameDayTime;
        WeekendReminderTime = weekendTime;
        IsEnabled = isEnabled;
        AllowAttendingLateResponse = allowAttendingLateResponse;
        UpdatedBy = updatedBy;
        UpdatedAt = now;
    }
}
