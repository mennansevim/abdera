namespace Abdera.Api.Modules.Messaging.Domain;

public record PlannedLessonReminder(NotificationJobType Type, DateTimeOffset SendAt);

// docs/10-decisions.md BA: bir dersin veli hatırlatmalarının ne zaman gideceğinin tek hesabı.
// İki hatırlatma vardır, yönetici ikisini ayrı ayrı açar: ders günü sabit saatte (hafta içi ve
// hafta sonu ayrı saat) ve dersten N saat önce. Ders kuran/taşıyan hiçbir yol saati kendi hesaplamaz.
public static class LessonReminderPlan
{
    // İki hatırlatma bundan yakınsa (ya da "dersten önce" sabit saatten önceye düşüyorsa) yalnızca
    // "dersten önce" gider. 1 saat: hafta sonu 08:00'de sorulup 10:00 dersi için 09:00'da tekrar gidebilsin.
    public static readonly TimeSpan MinimumGap = TimeSpan.FromHours(1);

    // Dersten 4 saat önce, 10:00 dersinde 06:00 demek: veliye bu saatten önce yazılmaz.
    public static readonly TimeOnly EarliestSendTime = new(8, 0);

    // Sabit saat derse bundan yakınsa (ya da dersten sonraya düşüyorsa) işe yaramaz.
    public static readonly TimeSpan MinimumNotice = TimeSpan.FromHours(1);

    public static readonly NotificationJobType[] Types =
        [NotificationJobType.LessonReminderSameDay, NotificationJobType.LessonReminder];

    public static bool IsLessonReminder(NotificationJobType type) => Types.Contains(type);

    /// <summary>
    /// Otomasyon kapalıysa boş döner. Açıksa her derse en az bir hatırlatma düşer: yalnızca sabit
    /// saat seçiliyken o saat derse yetişmiyorsa (sabah dersi) ya da çoktan geçtiyse (öğleden sonra
    /// eklenen/taşınan ders) hatırlatma dersten 1 saat önceye alınır; "N saat önce" geçmişse de öyle.
    /// Derse 1 saatten az kalmışsa dönen an geçmişte olabilir;
    /// geç kalmış hatırlatmanın kurulup kurulmayacağı çağıranın kararıdır.
    /// </summary>
    public static IReadOnlyList<PlannedLessonReminder> For(
        DateTimeOffset lessonStart, NotificationAutomationSettings settings, TimeZoneInfo schoolTimeZone, DateTimeOffset now)
    {
        if (!settings.IsEnabled) return [];

        var plan = new List<PlannedLessonReminder>(2);
        var beforeLesson = BeforeLessonInstant(lessonStart, settings.LessonReminderMinutesBefore, schoolTimeZone, now);

        if (settings.SameDayReminderEnabled)
        {
            var isWeekend = TimeZoneInfo.ConvertTime(lessonStart, schoolTimeZone).DayOfWeek is DayOfWeek.Saturday or DayOfWeek.Sunday;
            var sameDay = SameDayInstant(
                lessonStart, isWeekend ? settings.WeekendReminderTime : settings.SameDayReminderTime, schoolTimeZone);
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

    private static DateTimeOffset BeforeLessonInstant(
        DateTimeOffset lessonStart, int minutesBefore, TimeZoneInfo schoolTimeZone, DateTimeOffset now)
    {
        var requested = lessonStart.AddMinutes(-minutesBefore);
        var earliest = SameDayInstant(lessonStart, EarliestSendTime, schoolTimeZone);
        var latest = lessonStart - MinimumNotice;
        if (requested < earliest) requested = earliest < latest ? earliest : latest;

        // "4 saat önce" bugün eklenen/taşınan ya da ayarı bugün değişen derste çoktan geçmiş olabilir:
        // hemen ya da hiç göndermek yerine 1 saat önceye alınır.
        return requested > now ? requested : latest;
    }

    private static DateTimeOffset SameDayInstant(DateTimeOffset lessonStart, TimeOnly time, TimeZoneInfo schoolTimeZone)
    {
        var lessonDay = DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(lessonStart, schoolTimeZone).DateTime);
        var local = lessonDay.ToDateTime(time, DateTimeKind.Unspecified);
        return new DateTimeOffset(TimeZoneInfo.ConvertTimeToUtc(local, schoolTimeZone), TimeSpan.Zero);
    }
}
