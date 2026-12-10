using Abdera.Api.Modules.Progress.Domain;

namespace Abdera.Tests.Unit;

// Kullanıcı isteği (AS): "her yapay zeka yorumunu 4 haftalık paletlerde ekranda gösterebilelim."
// Her 4 haftalık dönem kendi yorumunu tutar; yorum dönem bitince bir kez üretilir, döneme
// sonradan not yazılırsa bir kez yenilenir. Dönemler sabit bir pazartesiden 28 günlük bloklardır.
public class ProgressSummaryPolicyTests
{
    private static readonly DateOnly Period = new(2026, 11, 2);

    private static ProgressSummary Cached(int noteCount, DateTimeOffset latestNoteAt) =>
        ProgressSummary.Create(Guid.NewGuid(), null, Period, "Yorum", noteCount, latestNoteAt, "model", latestNoteAt.AddDays(30));

    [Fact]
    public void Running_period_waits_until_four_weeks_pass()
    {
        var latest = new DateTimeOffset(2026, 11, 20, 9, 0, 0, TimeSpan.Zero);

        Assert.Equal(ProgressSummaryDecision.Waiting, ProgressSummary.Decide(null, 3, latest, periodEnded: false));
    }

    [Fact]
    public void Ended_period_without_summary_is_generated_even_with_a_single_note()
    {
        var latest = new DateTimeOffset(2026, 11, 20, 9, 0, 0, TimeSpan.Zero);

        Assert.Equal(ProgressSummaryDecision.Generate, ProgressSummary.Decide(null, 1, latest, periodEnded: true));
    }

    [Fact]
    public void Saved_summary_covering_the_same_notes_is_served()
    {
        var latest = new DateTimeOffset(2026, 11, 20, 9, 0, 0, TimeSpan.Zero);
        var cached = Cached(4, latest);

        // Veritabanı yuvarlaması (mikrosaniye) "yeni not" sayılmaz.
        Assert.Equal(ProgressSummaryDecision.ServeCached, ProgressSummary.Decide(cached, 4, latest.AddTicks(3), periodEnded: true));
    }

    [Fact]
    public void Late_note_in_an_ended_period_regenerates_its_summary_once()
    {
        var latest = new DateTimeOffset(2026, 11, 20, 9, 0, 0, TimeSpan.Zero);
        var cached = Cached(4, latest);

        Assert.Equal(ProgressSummaryDecision.Generate, ProgressSummary.Decide(cached, 5, latest.AddDays(20), periodEnded: true));
    }

    [Fact]
    public void Summary_carried_over_from_the_monthly_policy_is_shown_in_a_running_period()
    {
        var latest = new DateTimeOffset(2026, 11, 20, 9, 0, 0, TimeSpan.Zero);
        var cached = Cached(4, latest);

        Assert.Equal(ProgressSummaryDecision.ServeCached, ProgressSummary.Decide(cached, 6, latest.AddDays(2), periodEnded: false));
    }

    [Fact]
    public void Summary_period_must_start_on_a_period_boundary()
    {
        Assert.Throws<ArgumentException>(() =>
            ProgressSummary.Create(Guid.NewGuid(), null, Period.AddDays(1), "Yorum", 1, DateTimeOffset.UtcNow, "model", DateTimeOffset.UtcNow));
    }

    [Theory]
    [InlineData("2025-12-29", "2025-12-29")]
    [InlineData("2026-01-25", "2025-12-29")]
    [InlineData("2026-01-26", "2026-01-26")]
    [InlineData("2026-11-29", "2026-11-02")]
    [InlineData("2026-11-30", "2026-11-30")]
    [InlineData("2026-12-10", "2026-11-30")]
    [InlineData("2025-12-28", "2025-12-01")]
    public void Periods_are_fixed_28_day_blocks_from_a_monday(string day, string expectedStart)
    {
        var start = ProgressPeriod.StartFor(DateOnly.Parse(day));

        Assert.Equal(DateOnly.Parse(expectedStart), start);
        Assert.Equal(DayOfWeek.Monday, start.DayOfWeek);
        Assert.Equal(start.AddDays(27), ProgressPeriod.LastDay(start));
    }

    [Fact]
    public void Period_ends_on_the_day_after_its_last_day()
    {
        var start = new DateOnly(2026, 11, 2);

        Assert.False(ProgressPeriod.HasEnded(start, new DateOnly(2026, 11, 29)));
        Assert.True(ProgressPeriod.HasEnded(start, new DateOnly(2026, 11, 30)));
    }
}
