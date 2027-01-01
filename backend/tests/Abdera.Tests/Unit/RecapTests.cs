using Abdera.Api.Modules.Recap.Domain;
using Abdera.Api.Shared;

namespace Abdera.Tests.Unit;

public class RecapTests
{
    private static readonly Guid Student = Guid.NewGuid();
    private static readonly Guid Teacher = Guid.NewGuid();

    [Fact]
    public void Period_is_a_calendar_year_or_a_school_year()
    {
        var year = RecapPeriod.Parse("2026");
        Assert.Equal((new DateOnly(2026, 1, 1), new DateOnly(2026, 12, 31)), (year.From, year.To));

        var season = RecapPeriod.Parse("2026-2027");
        Assert.Equal((new DateOnly(2026, 9, 1), new DateOnly(2027, 8, 31)), (season.From, season.To));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("26")]
    [InlineData("2026-2028")]
    [InlineData("2026-2026")]
    [InlineData("2026; drop")]
    public void Malformed_period_is_rejected(string? value)
    {
        Assert.Throws<ValidationFailedException>(() => RecapPeriod.Parse(value));
    }

    [Fact]
    public void Group_lesson_counts_as_one_session()
    {
        var start = new DateTime(2026, 3, 3, 17, 0, 0);
        var sessions = RecapCalculator.Sessions(
        [
            new(Guid.NewGuid(), Teacher, start, 60, true),
            new(Guid.NewGuid(), Teacher, start, 60, true),
            new(Guid.NewGuid(), Guid.NewGuid(), start, 40, true),
            new(Guid.NewGuid(), Teacher, start.AddDays(7), 60, false),
        ]);

        Assert.Equal(2, sessions.Count);
        Assert.Equal(100, sessions.Sum(session => session.Minutes));
    }

    [Fact]
    public void Streak_is_the_longest_run_of_attended_lessons()
    {
        bool[] attended = [true, true, false, true, true, true, false, true];
        var lessons = attended.Select((came, i) => new RecapLesson(Student, Teacher, new DateTime(2026, 1, 5).AddDays(i * 7), 60, came));

        Assert.Equal(3, RecapCalculator.LongestStreak(lessons.Reverse()));
        Assert.Equal(0, RecapCalculator.LongestStreak([]));
    }

    [Fact]
    public void Week_starts_on_monday_and_a_tie_picks_the_earlier_time()
    {
        Assert.Equal([1, 0, 0, 0, 0, 0, 2], RecapCalculator.Weekdays([DayOfWeek.Sunday, DayOfWeek.Monday, DayOfWeek.Sunday]));

        var day = new DateTime(2026, 3, 3);
        Assert.Equal("16:30", RecapCalculator.TopTime([day.AddHours(18), day.AddHours(16.5)], byHour: false));
        Assert.Equal("16:00", RecapCalculator.TopTime([day.AddHours(18), day.AddHours(16.5)], byHour: true));
        Assert.Null(RecapCalculator.TopTime([], byHour: true));
    }

    [Theory]
    [InlineData("2026", "2026-07-02", "2027-01-01", 365.0 / 183)]   // yarım yıl
    [InlineData("2026", "2026-01-12", "2027-01-01", 1)]             // baştan beri kayıt var
    [InlineData("2026", "2025-03-01", "2027-01-01", 1)]             // kayıt dönemden eski
    [InlineData("2026", "2026-11-20", "2027-01-01", 1)]             // iki aydan kısa: tahmin yok
    [InlineData("2026-2027", "2026-10-01", "2027-01-01", 123.0 / 93)] // süren dönem bugüne kadar sayılır
    public void Late_records_are_scaled_to_the_elapsed_period(string period, string recordsFrom, string today, double expected) =>
        Assert.Equal(expected, RecapCalculator.FullPeriodFactor(RecapPeriod.Parse(period), DateOnly.Parse(recordsFrom), DateOnly.Parse(today)), 6);

    [Fact]
    public void Without_any_record_nothing_is_scaled() =>
        Assert.Equal(1, RecapCalculator.FullPeriodFactor(RecapPeriod.Parse("2026"), null, new DateOnly(2027, 1, 1)));
}
