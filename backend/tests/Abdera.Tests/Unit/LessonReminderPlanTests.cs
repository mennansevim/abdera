using Abdera.Api.Modules.Messaging.Domain;
using Abdera.Api.Shared;

namespace Abdera.Tests.Unit;

// docs/10-decisions.md BA: ders günü sabit saat + dersten N dakika önce.
public class LessonReminderPlanTests
{
    private static readonly TimeZoneInfo Istanbul = TimeZoneInfo.FindSystemTimeZoneById("Europe/Istanbul");
    private static readonly DateTimeOffset DayBefore = At("2026-12-22 10:00");

    private static DateTimeOffset At(string local) =>
        new DateTimeOffset(DateTime.Parse(local, System.Globalization.CultureInfo.InvariantCulture), TimeSpan.FromHours(3)).ToUniversalTime();

    private static NotificationAutomationSettings Settings(bool sameDay, bool beforeLesson, int minutes = 60, bool enabled = true)
    {
        var settings = NotificationAutomationSettings.CreateDefault(DayBefore);
        settings.Update(minutes, enabled, true, null, DayBefore, beforeLesson, sameDay, new TimeOnly(12, 0));
        return settings;
    }

    private static string Describe(string lesson, NotificationAutomationSettings settings, string? now = null) =>
        string.Join(", ", LessonReminderPlan.For(At($"2026-12-23 {lesson}"), settings, Istanbul, now is null ? DayBefore : At($"2026-12-23 {now}"))
            .Select(item => $"{item.Type}@{item.SendAt.ToOffset(TimeSpan.FromHours(3)):HH:mm}"));

    [Theory]
    [InlineData("18:00", "LessonReminderSameDay@12:00, LessonReminder@17:00")]
    [InlineData("15:00", "LessonReminderSameDay@12:00, LessonReminder@14:00")] // tam 2 saat ara
    [InlineData("14:30", "LessonReminder@13:30")]                              // ara 2 saatten az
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

    [Fact]
    public void Same_day_time_that_already_passed_is_not_sent_late()
    {
        // Ders 14:00'te bugün 18:00'e taşındı: öğlen hatırlatması "saati değişti" ile aynı anda gitmesin.
        Assert.Equal("LessonReminder@17:00", Describe("18:00", Settings(sameDay: true, beforeLesson: true), now: "14:00"));
        Assert.Equal("LessonReminderSameDay@17:00", Describe("18:00", Settings(sameDay: true, beforeLesson: false), now: "14:00"));
    }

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
        Assert.Throws<ValidationFailedException>(() => settings.Update(60, true, true, null, DayBefore, true, true, new TimeOnly(8, 30)));
        Assert.Throws<ValidationFailedException>(() => settings.Update(60, true, true, null, DayBefore, true, true, new TimeOnly(20, 30)));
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
        settings.Update(30, true, true, null, DayBefore);

        Assert.True(settings.SameDayReminderEnabled);
        Assert.Equal(new TimeOnly(12, 0), settings.SameDayReminderTime);
    }
}
