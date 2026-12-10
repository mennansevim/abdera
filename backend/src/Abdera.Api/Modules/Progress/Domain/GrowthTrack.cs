namespace Abdera.Api.Modules.Progress.Domain;

// Gelişim ekranındaki "Gelişim çizgisi"nin tek hesap yeri (docs/10-decisions.md AS).
//
// Kullanıcı isteği: "iyi not girildiği derslerde gelişim yukarı çıkarken, standart kaldığı ya
// da eksiği varsa yorumun derecesine göre yatay ya da aşağı yönlü hareket edebilecek; takdir
// noktasını yatay çizgi olarak kullan." Bu yüzden çizgi bir ORTALAMA değil BİRİKİMDİR:
// ortalama kullanılsaydı yüksekteki öğrenci her standart derste aşağı kayardı.
//
//   - Herkes 50'den başlar, çizgi 0-100 arasında kalır.
//   - Çok iyi (5): tavana (100) kalan yolun %20'si kadar çıkar; İyi (4): %8'i.
//     Tavana yaklaştıkça artış küçülür - çizgi yıllar içinde sınırsız büyümez, takdir
//     tek parlak dersle değil süreklilikle gelir (hep İyi: 15 ders, hep Çok iyi: 6 ders).
//   - Standart (3): değişmez. Eksik (2): -2. Zayıf (1): -5. Düşüşler sabit ve küçük:
//     tek kötü ders haftaların emeğini silmez.
//   - Gelmedi, Mazeretli ya da derecesiz ders hesaba girmez (çizgide boş halka); Standart
//     sayılmaz, cezalandırılmaz.
//   - Her enstrümana ayrı çizgi (bkz. StudentGrowth).
public static class GrowthTrack
{
    public const double StartScore = 50;
    public const double TakdirScore = 85;
    public const double TesekkurScore = 70;

    public const int Excellent = 5;
    public const int Good = 4;
    public const int Standard = 3;
    public const int Lacking = 2;
    public const int Weak = 1;

    private const double ExcellentRate = .20;
    private const double GoodRate = .08;
    private const double LackingDrop = 2;
    private const double WeakDrop = 5;

    public static bool IsValidRating(int? rating) => rating is null or (>= Weak and <= Excellent);

    public static double Apply(double score, int rating) => rating switch
    {
        Excellent => score + ExcellentRate * (100 - score),
        Good => score + GoodRate * (100 - score),
        Standard => score,
        Lacking => Math.Max(0, score - LackingDrop),
        Weak => Math.Max(0, score - WeakDrop),
        _ => throw new ArgumentOutOfRangeException(nameof(rating), "Ders derecesi 1 ile 5 arasında olmalı."),
    };

    // Takdire kaç ders kaldı: hep aynı dereceyle gelinirse. Takdirdeyse 0.
    public static int LessonsToTakdir(double score, int rating)
    {
        if (rating is not (Good or Excellent))
            throw new ArgumentOutOfRangeException(nameof(rating), "Yalnızca İyi ve Çok iyi dersler çizgiyi yükseltir.");
        var count = 0;
        while (score < TakdirScore && count < 999)
        {
            score = Apply(score, rating);
            count++;
        }
        return count;
    }

    // Derecesi seçilmemiş notlar (alan eklenmeden önce yazılanlar, WhatsApp'tan gelen notlar)
    // için not formundaki hızlı not cümlelerinden (frontend quick-note-bar.tsx NOTE_PHRASES)
    // çıkarım. Serbest metni yorumlamaz: yalnızca öğretmenin dokunarak eklediği bilinen
    // cümlelere bakar; hiçbiri yoksa ders çizgiyi oynatmaz (null).
    private static readonly string[] ExcellentPhrases = ["Belirgin ilerleme var"];
    private static readonly string[] GoodPhrases = ["Verimli bir ders oldu", "Ödevini yapmış"];
    private static readonly string[] LackingPhrases = ["Ödevini yapmamış", "Evde daha çok çalışmalı", "Dikkati dağınıktı"];

    public static int? InferRating(string? note)
    {
        if (string.IsNullOrWhiteSpace(note)) return null;
        static int Count(string text, string[] phrases) =>
            phrases.Count(phrase => text.Contains(phrase, StringComparison.CurrentCultureIgnoreCase));

        var excellent = Count(note, ExcellentPhrases);
        var good = Count(note, GoodPhrases);
        var lacking = Count(note, LackingPhrases);
        if (excellent + good + lacking == 0) return null;

        var positive = excellent + good;
        if (positive > lacking) return excellent > 0 && lacking == 0 ? Excellent : Good;
        if (lacking > positive) return Lacking;
        return Standard;
    }

    public static IReadOnlyList<GrowthPoint> Build(IEnumerable<GrowthLesson> lessons)
    {
        var score = StartScore;
        var points = new List<GrowthPoint>();
        foreach (var lesson in lessons.OrderBy(item => item.StartAt))
        {
            var before = score;
            GrowthPointKind kind;
            int? rating = null;
            var inferred = false;

            if (lesson.Attendance == GrowthAttendance.Absent) kind = GrowthPointKind.Absent;
            else if (lesson.Attendance == GrowthAttendance.Excused) kind = GrowthPointKind.Excused;
            else
            {
                rating = lesson.Rating;
                if (rating is null && lesson.NoteText is not null)
                {
                    rating = InferRating(lesson.NoteText);
                    inferred = rating is not null;
                }
                kind = rating is null ? GrowthPointKind.Unrated : GrowthPointKind.Rated;
                if (rating is { } value) score = Apply(score, value);
            }

            points.Add(new GrowthPoint(lesson.LessonId, lesson.StartAt, kind, rating, inferred, score - before, score));
        }
        return points;
    }
}

public enum GrowthAttendance { Unknown, Present, Absent, Excused }

public enum GrowthPointKind { Rated, Unrated, Absent, Excused }

// NoteText: dersin öğretmen notu; Rating boşsa çıkarım için kullanılır.
public record GrowthLesson(Guid LessonId, DateTimeOffset StartAt, GrowthAttendance Attendance, int? Rating, string? NoteText);

public record GrowthPoint(
    Guid LessonId,
    DateTimeOffset StartAt,
    GrowthPointKind Kind,
    int? Rating,
    bool RatingInferred,
    double Delta,
    double Score);
