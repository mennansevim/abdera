using System.Globalization;

namespace Abdera.Api.Modules.Recap.Domain;

// Yoklaması alınmış ders, okulun yerel saatiyle.
public sealed record RecapLesson(Guid StudentId, Guid TeacherId, DateTime LocalStart, int Minutes, bool Attended);

// Yıl özetindeki sayıların tek hesap yeri (docs/10-decisions.md BL). Yalnızca kutlanacak bilgi
// üretir: gelinmeyen ders, düşük derece ve borç hiçbir alanda yer almaz.
public static class RecapCalculator
{
    // Grup dersinde her öğrencinin ayrı ders satırı vardır; aynı öğretmenin aynı andaki satırları tek derstir.
    public static IReadOnlyList<RecapLesson> Sessions(IEnumerable<RecapLesson> lessons) =>
        lessons.Where(lesson => lesson.Attended)
            .GroupBy(lesson => (lesson.TeacherId, lesson.LocalStart))
            .Select(group => group.MaxBy(lesson => lesson.Minutes)!)
            .ToList();

    // Pazartesiden pazara yedi sayı.
    public static int[] Weekdays(IEnumerable<DayOfWeek> days)
    {
        var counts = new int[7];
        foreach (var day in days) counts[((int)day + 6) % 7]++;
        return counts;
    }

    // Eşitlikte erken saat: aynı veriden her açılışta aynı kare çıksın.
    public static string? TopTime(IEnumerable<DateTime> starts, bool byHour) =>
        starts.GroupBy(start => byHour ? new TimeOnly(start.Hour, 0) : new TimeOnly(start.Hour, start.Minute))
            .OrderByDescending(group => group.Count()).ThenBy(group => group.Key)
            .Select(group => group.Key.ToString("HH:mm", CultureInfo.InvariantCulture))
            .FirstOrDefault();

    public static int LongestStreak(IEnumerable<RecapLesson> lessons)
    {
        int best = 0, current = 0;
        foreach (var lesson in lessons.OrderBy(lesson => lesson.LocalStart))
        {
            current = lesson.Attended ? current + 1 : 0;
            best = Math.Max(best, current);
        }
        return best;
    }
}
