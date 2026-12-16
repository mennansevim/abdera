using Abdera.Api.Shared;

namespace Abdera.Api.Modules.Billing.Domain;

// docs/03-erd.md - Billing > receivables. Bir kurs kaydının bir aylık aidatı.
//
// Yeniden tasarım (docs/10-decisions.md H1): eskiden fee_plan_id + price_list_item_id
// üzerinden iki ara katmana bağlıydı; artık hesabın TAMAMINI kendi içinde taşıyor -
// taban tutar, uygulanan indirim yüzdesi, indirimin gerekçesi ve net tutar. Bir aidat
// satırına bakan admin "bu 5.700 TL nereden geldi" sorusunu başka tabloya gitmeden
// yanıtlayabiliyor; tarife sonradan değişse bile bu satır değişmiyor (fiyat snapshot'ı, A1).
//
// docs/05-state-models.md: OVERDUE'ya giden tek yol gecelik sweeper'dır (Unpaid/Partial +
// vade geçmiş) - ödeme kaydı asla doğrudan Overdue üretmez, yalnızca Paid/Partial hesaplar.
// Bu ayrım bilinçli: diyagramda "OVERDUE -> PARTIAL: kısmi ödeme girildi" var - yani vadesi
// geçmiş bir kayda kısmi ödeme gelince Overdue'da kalmaz, Partial'a döner.
public class Receivable
{
    public Guid Id { get; private set; }
    public Guid EnrollmentId { get; private set; }
    // Hangi tarifeden türediği - izlenebilirlik için. Tarife silinmez, kapatılır.
    public Guid TuitionRateId { get; private set; }
    public string Period { get; private set; } = null!;
    // İndirimden önceki tarife tutarı.
    public decimal BaseAmount { get; private set; }
    // Uygulanan indirimin bileşik yüzdesi (öğrenci indirimi + peşin ödeme indirimi
    // birlikte). Gösterim ve denetim içindir; tahsilat her zaman Amount ile karşılaştırılır.
    public decimal DiscountPercent { get; private set; }
    public string? DiscountReason { get; private set; }
    // Tahsil edilecek net tutar. Ödeme bununla karşılaştırılır.
    public decimal Amount { get; private set; }
    public string Currency { get; private set; } = "TRY";
    public DateOnly DueDate { get; private set; }
    public ReceivableStatus Status { get; private set; } = ReceivableStatus.Unpaid;
    // Yıl başı toplu ödeme kampanyasında birlikte üretilen ayları birbirine bağlar.
    public Guid? PrepayPlanId { get; private set; }
    // Yalnızca dönem aidatında (BillingCycle): dönemi açan dersin günü ve kendisi. Dönemi karta elle
    // yazılmış bir ders açtıysa AccruedLessonId boştur (AD10) - tahakkuk işareti AccruedOn'dur. Peşin
    // ödenmiş, henüz başlamamış dönemde ikisi de boştur - aidat ancak dönemin ilk dersi
    // işlendiğinde tahakkuk etmiş sayılır (kârlılık ve gelir raporları bu tarihe bakar).
    public DateOnly? AccruedOn { get; private set; }
    public Guid? AccruedLessonId { get; private set; }
    public DateTimeOffset CreatedAt { get; private set; }
    public DateTimeOffset UpdatedAt { get; private set; }

    private Receivable() { }

    public static Receivable Create(
        Guid enrollmentId, Guid tuitionRateId, string period, TuitionCalculator.Breakdown breakdown,
        string currency, DateOnly dueDate, DateTimeOffset now, Guid? prepayPlanId = null)
    {
        if (string.IsNullOrWhiteSpace(period)) throw new ArgumentException("Dönem boş olamaz.", nameof(period));
        if (breakdown.NetAmount < 0) throw new ArgumentException("Tutar negatif olamaz.", nameof(breakdown));
        if (breakdown.BaseAmount < 0) throw new ArgumentException("Taban tutar negatif olamaz.", nameof(breakdown));

        return new Receivable
        {
            Id = Guid.NewGuid(),
            EnrollmentId = enrollmentId,
            TuitionRateId = tuitionRateId,
            Period = period.Trim(),
            BaseAmount = breakdown.BaseAmount,
            DiscountPercent = breakdown.DiscountPercent,
            DiscountReason = breakdown.DiscountReason,
            Amount = breakdown.NetAmount,
            Currency = currency,
            DueDate = dueDate,
            Status = OpeningStatus(breakdown.NetAmount),
            PrepayPlanId = prepayPlanId,
            CreatedAt = now,
            UpdatedAt = now,
        };
    }

    // Net tutarı sıfır olan aidat (tam burs, tutarı sıfıra indirilmiş ay) kapanmış doğar (AW3):
    // tahsil edilecek para yok. Açık doğduğunda gece taraması onu "Gecikti"ye çeviriyor, veli
    // "Gecikti · ₺0", yönetici hatırlatma simgesi görüyordu.
    private static ReceivableStatus OpeningStatus(decimal netAmount) =>
        netAmount == 0m ? ReceivableStatus.Paid : ReceivableStatus.Unpaid;

    // Ödeme alınarak değil, tutarı sıfır olduğu için kapanmış aidat.
    public bool IsSettledAtZero => Status == ReceivableStatus.Paid && Amount == 0m;

    // Dönem aidatı. accruedOn/accruedLessonId boşsa dönem peşin tahsil ediliyordur ve henüz başlamamıştır.
    public static Receivable CreateCycle(
        Guid enrollmentId, Guid tuitionRateId, int cycleNumber, TuitionCalculator.Breakdown breakdown,
        string currency, DateOnly dueDate, DateTimeOffset now,
        DateOnly? accruedOn = null, Guid? accruedLessonId = null, Guid? prepayPlanId = null)
    {
        var receivable = Create(enrollmentId, tuitionRateId, BillingCycle.Key(cycleNumber), breakdown, currency, dueDate, now, prepayPlanId);
        receivable.AccruedOn = accruedOn;
        receivable.AccruedLessonId = accruedLessonId;
        return receivable;
    }

    // Dönemin ilk dersi işlendi (ya da yoklama düzeltmesiyle ilk ders başka bir derse kaydı).
    // Ödenmemiş aidatın vadesi tahakkuk gününe göre yeniden kurulur; ödenmiş olanınki değişmez.
    public void MarkAccrued(Guid? lessonId, DateOnly accruedOn, DateOnly dueDate, DateOnly today, DateTimeOffset now)
    {
        if (!BillingCycle.IsKey(Period))
            throw new InvalidOperationException("Yalnızca dönem aidatı derse bağlanabilir.");

        AccruedLessonId = lessonId;
        AccruedOn = accruedOn;
        if (Status is ReceivableStatus.Unpaid or ReceivableStatus.Overdue)
        {
            DueDate = dueDate;
            // Vade ileri kaydıysa gecikme de kalkar; sweeper yalnızca ileri yönde çalışır.
            if (Status == ReceivableStatus.Overdue && dueDate >= today) Status = ReceivableStatus.Unpaid;
        }
        UpdatedAt = now;
    }

    // Yoklama düzeltmesi dönemin ilk dersini geri aldı: peşin ödenmiş dönem yeniden "başlamamış" olur.
    public void Unaccrue(DateTimeOffset now)
    {
        AccruedLessonId = null;
        AccruedOn = null;
        UpdatedAt = now;
    }

    // Yoklama düzeltmesiyle iptal edilmiş bir dönem yeniden doldu. UNIQUE (enrollment_id, period)
    // ikinci bir satıra izin vermediği için iptal edilen satır yeni fiyatla yeniden açılır;
    // çağıran bunu audit_log'a yazar. accruedOn boşsa dönem peşin tahsil ediliyordur (CreateCycle gibi).
    public void ReopenCycle(
        Guid tuitionRateId, TuitionCalculator.Breakdown breakdown, string currency,
        Guid? lessonId, DateOnly? accruedOn, DateOnly dueDate, DateTimeOffset now, Guid? prepayPlanId = null)
    {
        if (Status != ReceivableStatus.Cancelled)
            throw new InvalidOperationException("Yalnızca iptal edilmiş dönem yeniden açılabilir.");

        TuitionRateId = tuitionRateId;
        BaseAmount = breakdown.BaseAmount;
        DiscountPercent = breakdown.DiscountPercent;
        DiscountReason = breakdown.DiscountReason;
        Amount = breakdown.NetAmount;
        Currency = currency;
        DueDate = dueDate;
        AccruedLessonId = lessonId;
        AccruedOn = accruedOn;
        PrepayPlanId = prepayPlanId;
        Status = OpeningStatus(breakdown.NetAmount);
        UpdatedAt = now;
    }

    // Peşin ödeme kampanyası, daha önce normal tarifeyle açılmış bir ayı da kapsayabilir.
    // O ay iptal edilip yenisi açılmaz - tutarı kampanya oranıyla yeniden hesaplanır.
    // Üzerine ödeme girilmiş bir aidat bu yolla değiştirilemez: tahsil edilmiş parayla
    // tutarsız bir satır üretmek, eksik/fazla bakiyeyi sessizce gizlerdi.
    public void Reprice(TuitionCalculator.Breakdown breakdown, Guid? prepayPlanId, DateTimeOffset now)
    {
        if (Status == ReceivableStatus.Cancelled)
            throw new ConflictException("İptal edilmiş bir aidatın tutarı değiştirilemez.");
        if (Status is (ReceivableStatus.Paid or ReceivableStatus.Partial) && !IsSettledAtZero)
            throw new ConflictException("Üzerinde ödeme bulunan bir aidatın tutarı değiştirilemez.");

        // Burs verilince sıfıra inen aidat kapanır, burs kalkınca yeniden açılır; diğer durumlarda
        // (Unpaid/Overdue) gecikme bilgisi korunur.
        if (breakdown.NetAmount == 0m || IsSettledAtZero) Status = OpeningStatus(breakdown.NetAmount);

        BaseAmount = breakdown.BaseAmount;
        DiscountPercent = breakdown.DiscountPercent;
        DiscountReason = breakdown.DiscountReason;
        Amount = breakdown.NetAmount;
        PrepayPlanId = prepayPlanId ?? PrepayPlanId;
        UpdatedAt = now;
    }

    // Ödeme kaydından sonra çağrılır - yalnızca ödenen tutara bakar, vadeye bakmaz.
    public void RecordPaymentEffect(decimal totalPaid, DateTimeOffset now)
    {
        if (Status == ReceivableStatus.Cancelled) return;

        var newStatus = totalPaid >= Amount
            ? ReceivableStatus.Paid
            : totalPaid > 0 ? ReceivableStatus.Partial : ReceivableStatus.Unpaid;

        if (newStatus != Status)
        {
            Status = newStatus;
            UpdatedAt = now;
        }
    }

    // Yalnızca gecelik OverdueReceivableSweeper tarafından çağrılır (docs/05-state-models.md:
    // "OVERDUE türetilmiş bir görünüm değil, saklanan bir durumdur").
    public void MarkOverdueIfPastDue(DateOnly today, DateTimeOffset now)
    {
        // AW3'ten önce açık doğmuş sıfır tutarlı satır gecikmez, kapanır.
        if (Amount == 0m && Status is (ReceivableStatus.Unpaid or ReceivableStatus.Partial or ReceivableStatus.Overdue))
        {
            Status = ReceivableStatus.Paid;
            UpdatedAt = now;
            return;
        }

        if (Status is ReceivableStatus.Unpaid or ReceivableStatus.Partial && DueDate < today)
        {
            Status = ReceivableStatus.Overdue;
            UpdatedAt = now;
        }
    }

    public void Cancel(DateTimeOffset now)
    {
        if (Status == ReceivableStatus.Paid && !IsSettledAtZero)
            throw new ConflictException("Ödenmiş bir aidat iptal edilemez.");

        Status = ReceivableStatus.Cancelled;
        UpdatedAt = now;
    }
}
