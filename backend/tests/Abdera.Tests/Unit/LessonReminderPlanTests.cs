using Abdera.Api.Modules.Messaging.Domain;
using Abdera.Api.Shared;

namespace Abdera.Tests.Unit;

// docs/10-decisions.md BA: ders günü sabit saat (hafta içi / hafta sonu ayrı) + dersten N saat önce.
public class LessonReminderPlanTests
{
    private static readonly TimeZoneInfo Istanbul = TimeZoneInfo.FindSystemTimeZoneById("Europe/Istanbul");
    private static readonly DateTimeOffset DayBefore = At("2026-12-22 10:00");

    private static DateTimeOffset At(string local) =>
        new DateTimeOffset(DateTime.Parse(local, System.Globalization.CultureInfo.InvariantCulture), TimeSpan.FromHours(3)).ToUniversalTime();

    private static NotificationAutomationSettings Settings(bool sameDay, bool beforeLesson, int minutes = 60, bool enabled = true, int weekendHour = 9)
    {
        var settings = NotificationAutomationSettings.CreateDefault(DayBefore);
        settings.Update(minutes, enabled, true, null, DayBefore, beforeLesson, sameDay, new TimeOnly(12, 0), new TimeOnly(weekendHour, 0));
        return settings;
    }

    private static string Describe(string lesson, NotificationAutomationSettings settings, string? now = null, string day = "2026-12-23") =>
        string.Join(", ", LessonReminderPlan.For(At($"{day} {lesson}"), settings, Istanbul, now is null ? DayBefore : At($"2026-12-23 {now}"))
            .Select(item => $"{item.Type}@{item.SendAt.ToOffset(TimeSpan.FromHours(3)):HH:mm}"));

    [Theory]
    [InlineData("18:00", "LessonReminderSameDay@12:00, LessonReminder@17:00")]
    [InlineData("15:00", "LessonReminderSameDay@12:00, LessonReminder@14:00")]
    [InlineData("14:00", "LessonReminderSameDay@12:00, LessonReminder@13:00")] // tam 1 saat ara
    [InlineData("13:30", "LessonReminder@12:30")]                              // ara 1 saatten az
    [InlineData("10:00", "LessonReminder@09:00")]                              // öğlen dersten sonra
    public void Both_reminders_go_only_when_they_are_far_enough_apart(string lesson, string expected) =>
        Assert.Equal(expected, Describe(lesson, Settings(sameDay: true, beforeLesson: true)));

    [Theory]
    [InlineData("18:00", "LessonReminderSameDay@12:00")]
    [InlineData("13:00", "LessonReminderSameDay@12:00")]
    [InlineData("12:30", "LessonReminderSameDay@11:30")]
    [InlineData("10:00", "LessonReminderSameDay@09:00")]
    public void Same_day_only_never_leaves_a_lesson_without_a_reminder(string lesson, string expected) =>
        Assert.Equal(expected, Describe(lesson, Settings(sameDay: true, beforeLesson: false)));

    // BA8: 26 Aralık 2026 cumartesi, 27 Aralık pazar.
    [Theory]
    [InlineData("2026-12-26", "10:00", 8, "LessonReminderSameDay@08:00, LessonReminder@09:00")]
    [InlineData("2026-12-26", "10:00", 9, "LessonReminder@09:00")] // aynı saate düşer, tek mesaj
    [InlineData("2026-12-27", "15:00", 9, "LessonReminderSameDay@09:00, LessonReminder@14:00")]
    [InlineData("2026-12-25", "15:00", 9, "LessonReminderSameDay@12:00, LessonReminder@14:00")] // cuma
    public void Weekend_lessons_use_their_own_time(string day, string lesson, int weekendHour, string expected) =>
        Assert.Equal(expected, Describe(lesson, Settings(sameDay: true, beforeLesson: true, weekendHour: weekendHour), day: day));

    [Theory]
    [InlineData("18:00", 240, "LessonReminderSameDay@12:00, LessonReminder@14:00")]
    [InlineData("14:00", 240, "LessonReminder@10:00")] // öğlenden önceye düşer: yalnızca o gider
    [InlineData("10:00", 240, "LessonReminder@08:00")] // 06:00'da veliye yazılmaz
    [InlineData("08:30", 120, "LessonReminder@07:30")]
    public void Hours_before_the_lesson_never_reach_into_the_early_morning(string lesson, int minutes, string expected) =>
        Assert.Equal(expected, Describe(lesson, Settings(sameDay: true, beforeLesson: true, minutes: minutes)));

    [Fact]
    public void Same_day_time_that_already_passed_is_not_sent_late()
    {
        // Ders 14:00'te bugün 18:00'e taşındı: öğlen hatırlatması "saati değişti" ile aynı anda gitmesin.
        Assert.Equal("LessonReminder@17:00", Describe("18:00", Settings(sameDay: true, beforeLesson: true), now: "14:00"));
        Assert.Equal("LessonReminderSameDay@17:00", Describe("18:00", Settings(sameDay: true, beforeLesson: false), now: "14:00"));
    }

    [Theory]
    [InlineData("15:00", "12:00", false, "LessonReminder@14:00")] // ayar 12:00'de 4 saate çekildi: 11:00 geçti
    [InlineData("14:00", "11:00", true, "LessonReminderSameDay@12:00, LessonReminder@13:00")]
    [InlineData("18:00", "13:00", true, "LessonReminder@14:00")]  // 14:00 henüz geçmedi
    public void Hours_before_that_already_passed_fall_back_to_one_hour(string lesson, string now, bool sameDay, string expected) =>
        Assert.Equal(expected, Describe(lesson, Settings(sameDay, beforeLesson: true, minutes: 240), now));

    [Fact]
    public void Default_settings_keep_the_single_reminder_and_disabled_automation_plans_nothing()
    {
        Assert.Equal("LessonReminder@17:00", Describe("18:00", NotificationAutomationSettings.CreateDefault(DayBefore)));
        Assert.Equal("", Describe("18:00", Settings(sameDay: true, beforeLesson: true, enabled: false)));
    }

    [Fact]
    public void Settings_reject_an_empty_selection_and_a_time_outside_the_day()
    {
        var settings = NotificationAutomationSettings.CreateDefault(DayBefore);
        Assert.Throws<ValidationFailedException>(() => settings.Update(60, true, true, null, DayBefore, false, false));
        Assert.Throws<ValidationFailedException>(() => settings.Update(60, true, true, null, DayBefore, true, true, new TimeOnly(8, 0)));
        Assert.Throws<ValidationFailedException>(() => settings.Update(60, true, true, null, DayBefore, true, true, new TimeOnly(12, 30)));
        Assert.Throws<ValidationFailedException>(() => settings.Update(60, true, true, null, DayBefore, true, true, new TimeOnly(12, 0), new TimeOnly(10, 0)));
    }

    // BA7: ekranda ayrı aç/kapa yok - iki kutu da boş kaydedilince otomasyon kapanır.
    [Fact]
    public void Clearing_both_reminders_is_accepted_when_automation_is_turned_off()
    {
        Assert.Equal("", Describe("18:00", Settings(sameDay: false, beforeLesson: false, enabled: false)));
    }

    [Fact]
    public void Fields_an_older_client_does_not_send_stay_as_they_were()
    {
        var settings = Settings(sameDay: true, beforeLesson: true);
        settings.Update(120, true, true, null, DayBefore);

        Assert.True(settings.SameDayReminderEnabled);
        Assert.Equal(new TimeOnly(12, 0), settings.SameDayReminderTime);
        Assert.Equal(new TimeOnly(9, 0), settings.WeekendReminderTime);
    }
}
