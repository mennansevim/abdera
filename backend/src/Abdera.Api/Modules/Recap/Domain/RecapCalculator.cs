using System.Globalization;

namespace Abdera.Api.Modules.Recap.Domain;

// Yoklaması alınmış ders, okulun yerel saatiyle.
public sealed record RecapLesson(Guid StudentId, Guid TeacherId, DateTime LocalStart, int Minutes, bool Attended);

// Yıl özetindeki sayıların tek hesap yeri (docs/10-decisions.md BL). Yalnızca kutlanacak bilgi
// üretir: gelinmeyen ders, düşük derece ve borç hiçbir alanda yer almaz.
public static class RecapCalculator
{
    private const int StartToleranceDays = 14;
    private const int MinRecordedDays = 60;

    // Okul programı dönemin ortasında kullanmaya başladıysa ders ve süre dönemin tamamına oranlanır (BL7):
    // dönemin bugüne kadarki günü / kayıt tutulan gün. Kayıt baştan varsa ya da iki aydan kısaysa 1.
    public static double FullPeriodFactor(RecapPeriod period, DateOnly? recordsFrom, DateOnly today)
    {
        var end = period.To < today ? period.To : today;
        if (recordsFrom is not { } start || start <= period.From.AddDays(StartToleranceDays)) return 1;
        var recorded = end.DayNumber - start.DayNumber + 1;
        return recorded < MinRecordedDays ? 1 : (double)(end.DayNumber - period.From.DayNumber + 1) / recorded;
    }

    public static int Scale(int count, double factor) => (int)Math.Round(count * factor, MidpointRounding.AwayFromZero);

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
