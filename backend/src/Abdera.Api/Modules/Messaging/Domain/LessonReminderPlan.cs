namespace Abdera.Api.Modules.Messaging.Domain;

public record PlannedLessonReminder(NotificationJobType Type, DateTimeOffset SendAt);

// docs/10-decisions.md BA: bir dersin veli hatırlatmalarının ne zaman gideceğinin tek hesabı.
// İki hatırlatma vardır, yönetici ikisini ayrı ayrı açar: ders günü sabit saatte (örn. 12:00) ve
// dersten N dakika önce. Ders kuran/taşıyan hiçbir yol saati kendi hesaplamaz.
public static class LessonReminderPlan
{
    // İki hatırlatma bundan yakınsa yalnızca derse yakın olan gider.
    public static readonly TimeSpan MinimumGap = TimeSpan.FromHours(2);

    // Sabit saat derse bundan yakınsa (ya da dersten sonraya düşüyorsa) işe yaramaz.
    public static readonly TimeSpan MinimumNotice = TimeSpan.FromHours(1);

    public static readonly NotificationJobType[] Types =
        [NotificationJobType.LessonReminderSameDay, NotificationJobType.LessonReminder];

    public static bool IsLessonReminder(NotificationJobType type) => Types.Contains(type);

    /// <summary>
    /// Otomasyon kapalıysa boş döner. Açıksa her derse en az bir hatırlatma düşer: yalnızca sabit
    /// saat seçiliyken o saat derse yetişmiyorsa (sabah dersi) ya da çoktan geçtiyse (öğleden sonra
    /// eklenen/taşınan ders) hatırlatma dersten 1 saat önceye alınır. Dönen an geçmişte olabilir;
    /// geç kalmış hatırlatmanın kurulup kurulmayacağı çağıranın kararıdır.
    /// </summary>
    public static IReadOnlyList<PlannedLessonReminder> For(
        DateTimeOffset lessonStart, NotificationAutomationSettings settings, TimeZoneInfo schoolTimeZone, DateTimeOffset now)
    {
        if (!settings.IsEnabled) return [];

        var plan = new List<PlannedLessonReminder>(2);
        var beforeLesson = lessonStart.AddMinutes(-settings.LessonReminderMinutesBefore);

        if (settings.SameDayReminderEnabled)
        {
            var sameDay = SameDayInstant(lessonStart, settings.SameDayReminderTime, schoolTimeZone);
            var usable = sameDay > now && sameDay <= lessonStart - MinimumNotice;

            if (!settings.BeforeLessonReminderEnabled)
                plan.Add(new(NotificationJobType.LessonReminderSameDay, usable ? sameDay : lessonStart - MinimumNotice));
            else if (usable && beforeLesson - sameDay >= MinimumGap)
                plan.Add(new(NotificationJobType.LessonReminderSameDay, sameDay));
        }

        if (settings.BeforeLessonReminderEnabled)
            plan.Add(new(NotificationJobType.LessonReminder, beforeLesson));

        return plan;
    }

    private static DateTimeOffset SameDayInstant(DateTimeOffset lessonStart, TimeOnly time, TimeZoneInfo schoolTimeZone)
    {
        var lessonDay = DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(lessonStart, schoolTimeZone).DateTime);
        var local = lessonDay.ToDateTime(time, DateTimeKind.Unspecified);
        return new DateTimeOffset(TimeZoneInfo.ConvertTimeToUtc(local, schoolTimeZone), TimeSpan.Zero);
    }
}
