using Abdera.Api.Modules.Progress.Domain;

namespace Abdera.Tests.Unit;

// Gelişim çizgisi (AS): iyi ders yukarı, standart ders düz, eksik ders derecesine göre aşağı;
// takdir 85'te sabit bir eşik. Hesabın tek yeri GrowthTrack.
public class GrowthTrackTests
{
    private static readonly DateTimeOffset Start = new(2026, 9, 5, 8, 0, 0, TimeSpan.Zero);

    private static GrowthLesson Lesson(int index, int? rating, GrowthAttendance attendance = GrowthAttendance.Present, string? note = null) =>
        new(Guid.NewGuid(), Start.AddDays(7 * index), attendance, rating, note);

    [Theory]
    [InlineData(5, 60)]
    [InlineData(4, 54)]
    [InlineData(3, 50)]
    [InlineData(2, 48)]
    [InlineData(1, 45)]
    public void Each_rating_moves_the_line_from_the_start_score(int rating, double expected)
    {
        Assert.Equal(expected, GrowthTrack.Apply(GrowthTrack.StartScore, rating), 6);
    }

    [Fact]
    public void Standard_lessons_keep_a_high_line_flat_instead_of_averaging_it_down()
    {
        var points = GrowthTrack.Build(
            Enumerable.Range(0, 8).Select(index => Lesson(index, 5))
                .Concat(Enumerable.Range(8, 5).Select(index => Lesson(index, 3))));

        var afterExcellent = points[7].Score;
        Assert.All(points.Skip(8), point => Assert.Equal(afterExcellent, point.Score));
        Assert.All(points.Skip(8), point => Assert.Equal(0, point.Delta));
    }

    [Fact]
    public void Gains_shrink_near_the_ceiling_so_takdir_needs_a_steady_run()
    {
        Assert.Equal(15, GrowthTrack.LessonsToTakdir(GrowthTrack.StartScore, GrowthTrack.Good));
        Assert.Equal(6, GrowthTrack.LessonsToTakdir(GrowthTrack.StartScore, GrowthTrack.Excellent));
        Assert.Equal(0, GrowthTrack.LessonsToTakdir(90, GrowthTrack.Good));
        Assert.True(GrowthTrack.Apply(80, GrowthTrack.Good) - 80 < GrowthTrack.Apply(50, GrowthTrack.Good) - 50);
    }

    [Fact]
    public void Line_stays_within_zero_and_one_hundred()
    {
        var down = GrowthTrack.Build(Enumerable.Range(0, 20).Select(index => Lesson(index, 1)));
        var up = GrowthTrack.Build(Enumerable.Range(0, 60).Select(index => Lesson(index, 5)));

        Assert.Equal(0, down[^1].Score);
        Assert.InRange(up[^1].Score, 99, 100);
    }

    [Fact]
    public void Absent_excused_and_unrated_lessons_do_not_move_the_line_and_are_not_counted_as_standard()
    {
        var points = GrowthTrack.Build([
            Lesson(0, 4),
            Lesson(1, 5, GrowthAttendance.Absent),
            Lesson(2, null, GrowthAttendance.Excused),
            Lesson(3, null),
            Lesson(4, null, GrowthAttendance.Unknown, "Aynı bölümde çalıştık."),
        ]);

        Assert.Equal(
            [GrowthPointKind.Rated, GrowthPointKind.Absent, GrowthPointKind.Excused, GrowthPointKind.Unrated, GrowthPointKind.Unrated],
            points.Select(point => point.Kind));
        Assert.All(points.Skip(1), point => Assert.Equal(54, point.Score, 6));
        Assert.Null(points[1].Rating);
    }

    [Fact]
    public void Points_are_ordered_by_lesson_time()
    {
        var late = Lesson(3, 1);
        var early = Lesson(0, 5);

        var points = GrowthTrack.Build([late, early]);

        Assert.Equal(early.LessonId, points[0].LessonId);
        Assert.Equal(55, points[1].Score, 6);
    }

    [Theory]
    [InlineData("Belirgin ilerleme var. Verimli bir ders oldu.", 5)]
    [InlineData("Verimli bir ders oldu. Ödevini yapmış.", 4)]
    [InlineData("Belirgin ilerleme var. Dikkati dağınıktı.", 3)]
    [InlineData("Ödevini yapmamış. Evde daha çok çalışmalı.", 2)]
    [InlineData("ödevini yapmamış", 2)]
    [InlineData("Ritim daha dengeli, sol el güçleniyor.", null)]
    [InlineData(null, null)]
    public void Missing_rating_is_inferred_only_from_the_quick_note_phrases(string? note, int? expected)
    {
        Assert.Equal(expected, GrowthTrack.InferRating(note));
    }

    [Fact]
    public void Explicit_rating_wins_over_the_phrases_and_inferred_ratings_are_marked()
    {
        var points = GrowthTrack.Build([
            Lesson(0, 3, note: "Belirgin ilerleme var."),
            Lesson(1, null, note: "Belirgin ilerleme var."),
        ]);

        Assert.Equal(3, points[0].Rating);
        Assert.False(points[0].RatingInferred);
        Assert.Equal(5, points[1].Rating);
        Assert.True(points[1].RatingInferred);
        Assert.Equal(60, points[1].Score, 6);
    }

    [Theory]
    [InlineData(0)]
    [InlineData(6)]
    public void Rating_outside_one_to_five_is_rejected(int rating)
    {
        Assert.False(GrowthTrack.IsValidRating(rating));
        Assert.Throws<ArgumentOutOfRangeException>(() => LessonNote.Create(
            Guid.NewGuid(), Guid.NewGuid(), null, "Not", null, null, null, null, DateTimeOffset.UtcNow, rating: rating));
    }
}
