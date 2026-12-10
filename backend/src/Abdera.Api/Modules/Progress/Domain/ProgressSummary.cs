namespace Abdera.Api.Modules.Progress.Domain;

// Gelişim ekranındaki yapay zekâ yorumları: her 4 haftalık dönem için bir yorum
// (docs/10-decisions.md AS; C3/L bölümündeki "ayda bir yenilenen tek yorum" politikasının yerini aldı).
//
// Kullanıcı isteği: "her yapay zeka yorumunu 4 haftalık paletlerde ekranda gösterebilelim."
// Eskiden öğrenci başına tek satır vardı ve her ay üzerine yazılıyordu; artık her dönem kendi
// satırını tutar, eski yorumlar kaybolmaz. Dönemi ProgressPeriod belirler (sabit pazartesiden
// 28 günlük bloklar, ders gününe göre).
//
// Yorum dönemin notlarından üretilir. Parmak izi ("dönemdeki not sayısı + en yeni notun zamanı")
// döneme sonradan yazılan bir notu yakalar. Not silinince yalnızca o dönemin satırı silinir
// (LessonNotes.DeleteAsync): silinen notu özetleyen yorum gösterilmesin.
//
// TeacherId kapsamı: öğretmen gelişim ekranında yalnızca KENDİ notlarını görür
// (StudentProgress.ListAsync). Başka öğretmenin notlarından üretilmiş bir yorumu ona göstermek
// o notları dolaylı yoldan sızdırırdı; bu yüzden yorum (öğrenci, öğretmen, dönem) başına tutulur.
// TeacherId null = tüm notlar (yönetici görünümü).
public enum ProgressSummaryDecision
{
    // Dönem sürüyor ve henüz yorum yok: 4 hafta dolunca üretilir.
    Waiting,
    ServeCached,
    Generate,
}

public class ProgressSummary
{
    public Guid Id { get; private set; }
    public Guid StudentId { get; private set; }
    public Guid? TeacherId { get; private set; }
    public DateOnly PeriodStart { get; private set; }
    public string Summary { get; private set; } = null!;
    public int SourceNoteCount { get; private set; }
    public DateTimeOffset SourceLatestNoteAt { get; private set; }
    public string Model { get; private set; } = null!;
    public DateTimeOffset CreatedAt { get; private set; }
    public DateTimeOffset UpdatedAt { get; private set; }

    private ProgressSummary() { }

    public static ProgressSummary Create(
        Guid studentId, Guid? teacherId, DateOnly periodStart, string summary, int sourceNoteCount,
        DateTimeOffset sourceLatestNoteAt, string model, DateTimeOffset now)
    {
        if (ProgressPeriod.StartFor(periodStart) != periodStart)
            throw new ArgumentException("Dönem başlangıcı bir 4 haftalık dönemin ilk günü olmalı.", nameof(periodStart));

        return new ProgressSummary
        {
            Id = Guid.NewGuid(),
            StudentId = studentId,
            TeacherId = teacherId,
            PeriodStart = periodStart,
            Summary = summary,
            SourceNoteCount = sourceNoteCount,
            SourceLatestNoteAt = sourceLatestNoteAt,
            Model = model,
            CreatedAt = now,
            UpdatedAt = now,
        };
    }

    // PostgreSQL timestamptz mikrosaniyeye yuvarlar; .NET tarafındaki değer 100ns hassasiyetinde
    // olabilir. Aynı anı temsil eden iki değer yuvarlama yüzünden "farklı" görünüp her açılışta
    // gereksiz bir AI çağrısı tetiklemesin.
    public bool IsCurrentFor(int noteCount, DateTimeOffset latestNoteAt) =>
        SourceNoteCount == noteCount &&
        Math.Abs((SourceLatestNoteAt - latestNoteAt).Ticks) < TimeSpan.TicksPerMillisecond;

    // Bir dönemin yorumu için tek karar noktası:
    //   - Dönem bitmeden yorum üretilmez (maliyet bugünkü "ayda bir" düzeyinde kalır). Önceki
    //     politikadan dönemine taşınmış bir yorum varsa o gösterilir.
    //   - Dönem bitmiş ve kayıtlı yorum aynı notları kapsıyorsa olduğu gibi gösterilir.
    //   - Dönem bitmiş ve yorum yoksa ya da döneme sonradan not yazılmışsa bir kez üretilir.
    public static ProgressSummaryDecision Decide(
        ProgressSummary? cached, int noteCount, DateTimeOffset latestNoteAt, bool periodEnded)
    {
        if (!periodEnded)
            return cached is null ? ProgressSummaryDecision.Waiting : ProgressSummaryDecision.ServeCached;
        if (cached is not null && cached.IsCurrentFor(noteCount, latestNoteAt))
            return ProgressSummaryDecision.ServeCached;
        return ProgressSummaryDecision.Generate;
    }

    public void Refresh(string summary, int sourceNoteCount, DateTimeOffset sourceLatestNoteAt, string model, DateTimeOffset now)
    {
        Summary = summary;
        SourceNoteCount = sourceNoteCount;
        SourceLatestNoteAt = sourceLatestNoteAt;
        Model = model;
        UpdatedAt = now;
    }
}
