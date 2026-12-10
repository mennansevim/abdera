namespace Abdera.Api.Modules.Progress.Domain;

// Yapay zekâ yorumlarının 4 haftalık dönemleri (docs/10-decisions.md AS).
//
// Kullanıcı isteği: "her yapay zeka yorumunu 4 haftalık paletlerde ekranda gösterebilelim."
// Dönemler sabit bir pazartesiden başlayan 28 günlük bloklardır; öğrenciye göre kaymaz. Böylece
// aynı öğretmenin bütün öğrencilerinde dönem sınırları aynıdır ve migration eski yorumları SQL'de
// aynı formülle dönemine yerleştirebilir (20261210120000_ProgressRatingsAndPeriods). Gün, okulun
// yerel takvimindeki ders günüdür (IClock.ToSchoolLocal).
public static class ProgressPeriod
{
    public const int LengthDays = 28;

    // Pazartesi. Değiştirilirse kayıtlı yorumların period_start'ları da taşınmalı.
    public static readonly DateOnly Anchor = new(2025, 12, 29);

    public static DateOnly StartFor(DateOnly day)
    {
        var offset = day.DayNumber - Anchor.DayNumber;
        var index = (int)Math.Floor(offset / (double)LengthDays);
        return Anchor.AddDays(index * LengthDays);
    }

    // Dönemin son günü (dahil).
    public static DateOnly LastDay(DateOnly start) => start.AddDays(LengthDays - 1);

    public static bool HasEnded(DateOnly start, DateOnly today) => start.AddDays(LengthDays) <= today;
}
