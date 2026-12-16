using System.Text.Json;
using Abdera.Api.Modules.Attendance.Domain;
using Abdera.Api.Modules.Auth.Domain;
using Abdera.Api.Modules.Billing.Domain;
using Abdera.Api.Modules.People.Domain;
using Abdera.Api.Modules.Scheduling.Domain;
using Abdera.Api.Shared;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace Abdera.Api.Modules.Billing.Infrastructure;

// Dönem aidatının tek tahakkuk yeri (docs/10-decisions.md AD, BillingCycle). Attendance modülü
// her yoklama yazışından sonra bu açık servisi çağırır; kart (yalnızca Geldi) baştan sayılır
// ve olması gereken dönem aidatları ile mevcutlar eşitlenir. Yeniden saymak, "bu yoklama kaçıncı
// satır" diye artımlı tutmaktan sağlam: geçmiş bir dersin yoklaması düzeltildiğinde de doğru sonuç
// çıkar ve günde kaç kez çağrılırsa çağrılsın aynı yere varır.
//
// Kural: n. dönemin ilk dersi işlendiğinde n. dönem aidatı açılır. Peşin ödenmiş dönem zaten
// vardır, yalnızca o derse bağlanır (tahakkuk eder). Yoklama düzeltmesi bir dönemi geri alırsa
// ödenmemiş aidat iptal edilir, ödenmiş olan "peşin, henüz başlamamış" hâline döner.
public static class CycleReceivableAccruer
{
    // Kart satırı: sistemdeki yoklamalı bir ders (LessonId) ya da karta elle yazılmış geçmiş ders (EntryId, AD10).
    public record CountedLesson(Guid? LessonId, DateTimeOffset StartAt, DateOnly Date, AttendanceStatus Status, Guid? EntryId = null);

    // Kartta sayılan (Geldi) ve sayılmayan (Gelmedi, Mazeretli) dersler, tarih sırasıyla. Elle yazılan
    // geçmiş dersler "Geldi" sayılır; aynı güne sistemde ders varsa o esas alınır, elle satır sayılmaz.
    public static async Task<List<CountedLesson>> LoadCardLessonsAsync(
        AbderaDbContext db, IClock clock, Enrollment enrollment, DateOnly countingFrom)
    {
        var from = LessonGenerator.ToUtcInstant(countingFrom, TimeOnly.MinValue, clock.SchoolTimeZone);
        DateTimeOffset? until = enrollment.EndedAt is { } ended
            ? LessonGenerator.ToUtcInstant(ended.AddDays(1), TimeOnly.MinValue, clock.SchoolTimeZone)
            : null;

        // Modüller arası okuma açık id sorgularıyla (CLAUDE.md). Ders ile kurs kaydı arasında FK yok:
        // birebir kayıt öğrenci + enstrümanla eşleşir (öğretmen değişse de kart aynı kalır).
        var rows = await db.Lessons.AsNoTracking()
            .Where(lesson => lesson.StudentId == enrollment.StudentId && lesson.InstrumentId == enrollment.InstrumentId
                && lesson.StartAt >= from && (until == null || lesson.StartAt < until))
            .Join(db.LessonAttendances.AsNoTracking(), lesson => lesson.Id, attendance => attendance.LessonId,
                (lesson, attendance) => new { lesson.Id, lesson.StartAt, attendance.Status })
            .OrderBy(row => row.StartAt).ThenBy(row => row.Id)
            .ToListAsync();

        var lessons = rows
            .Select(row => new CountedLesson(row.Id, row.StartAt, DateOnly.FromDateTime(clock.ToSchoolLocal(row.StartAt).Date), row.Status))
            .ToList();
        var lessonDays = lessons.Select(lesson => lesson.Date).ToHashSet();

        var entries = await db.ManualAttendanceEntries.AsNoTracking()
            .Where(entry => entry.EnrollmentId == enrollment.Id && entry.Date >= countingFrom
                && (enrollment.EndedAt == null || entry.Date <= enrollment.EndedAt))
            .ToListAsync();
        lessons.AddRange(entries
            .Where(entry => !lessonDays.Contains(entry.Date))
            .Select(entry => new CountedLesson(
                null, LessonGenerator.ToUtcInstant(entry.Date, TimeOnly.MinValue, clock.SchoolTimeZone), entry.Date,
                AttendanceStatus.Present, entry.Id)));

        return lessons.OrderBy(lesson => lesson.StartAt).ThenBy(lesson => lesson.LessonId ?? lesson.EntryId).ToList();
    }

    // Yalnızca Geldi satır doldurur (AD13). Mazeretli telafi hakkı doğurur; telafi dersi Geldi
    // işaretlenince satırı o doldurur - aynı ders iki kez sayılmasın.
    public static bool Fills(AttendanceStatus status) => status is AttendanceStatus.Present;

    // Kartın saymaya başladığı gün (BillingCycle.StartFor). Null: bu kayıt dönemle faturalanmıyor.
    public static DateOnly? CountingFrom(Enrollment enrollment, BillingSettings settings) =>
        BillingCycle.StartFor(enrollment.CourseKind, enrollment.CycleStartsOn, enrollment.StartedAt, settings.CycleBillingStartsOn);

    // Sayaç başladıktan sonra açılmış (geçiş öncesi) aylık aidatlar dönemleri SIRAYLA karşılar (AD14):
    // sayaç ayından bugüne açılmış ilk aylık aidat 1. dönemin, ikincisi 2. dönemin ücretidir; bu
    // dönemler için D00n açılmaz. Eylül ortasında başlayıp eylülü ödenmiş, ekimi açık kalmış öğrencide
    // eylül 1. dönemi, ekim 2. dönemi karşılar - aynı derslere ikinci borç yazılmaz.
    public static List<Receivable> CoveringMonthlies(IEnumerable<Receivable> receivables, DateOnly countingFrom, DateOnly today)
    {
        var months = CoverableMonths(countingFrom, today);
        return receivables
            .Where(r => months.Contains(r.Period) && r.Status != ReceivableStatus.Cancelled)
            .OrderBy(r => r.Period, StringComparer.Ordinal)
            .ToList();
    }

    public static async Task<List<Receivable>> FindCoveringMonthliesAsync(AbderaDbContext db, Guid enrollmentId, DateOnly countingFrom, DateOnly today)
    {
        var months = CoverableMonths(countingFrom, today);
        var candidates = await db.Receivables.AsNoTracking()
            .Where(r => r.EnrollmentId == enrollmentId && months.Contains(r.Period))
            .ToListAsync();
        return CoveringMonthlies(candidates, countingFrom, today);
    }

    // Hangi dönemi hangi aylık aidat karşılıyor (AD14). Her 4 ders bir ödeme: alınmış ödemeler en
    // erken dönemleri karşılar - önce ödeme görmüş aylık aidatlar (ay sırasıyla), sonra ödenmemişler.
    // Ekimi ödenmiş, eylülü açık öğrencide ekim 1., eylül 2. dönemdir (AD16). Ödeme görmüş bir D00n
    // kendi dönemini korur ve aylık aidat bir sonrakine kayar: eylül, ekim ve D002'si ödenmiş öğrencide
    // eylül 1., D002 2., ekim 3. dönemi (peşin) karşılar - para ne kaybolur ne de 3. dönem başlayınca
    // ikinci kez istenir. Ödenmemiş D00n'nin yerini aylık aidat alır (geri alınır).
    public static Dictionary<int, Receivable> AssignCoverage(
        IReadOnlyList<Receivable> monthlies, IReadOnlyDictionary<int, Receivable> cycleDues, IReadOnlyDictionary<Guid, decimal> paid)
    {
        var coverage = new Dictionary<int, Receivable>();
        var number = 1;
        var ordered = monthlies
            .OrderBy(monthly => paid.GetValueOrDefault(monthly.Id) > 0m ? 0 : 1)
            .ThenBy(monthly => monthly.Period, StringComparer.Ordinal);
        foreach (var monthly in ordered)
        {
            while (cycleDues.TryGetValue(number, out var due) && due.Status != ReceivableStatus.Cancelled && paid.GetValueOrDefault(due.Id) > 0m)
                number++;
            coverage[number++] = monthly;
        }
        return coverage;
    }

    public static async Task<Dictionary<int, Receivable>> FindCoverageAsync(AbderaDbContext db, Guid enrollmentId, DateOnly countingFrom, DateOnly today)
    {
        var monthlies = await FindCoveringMonthliesAsync(db, enrollmentId, countingFrom, today);
        if (monthlies.Count == 0) return [];
        var dues = (await db.Receivables.AsNoTracking()
                .Where(r => r.EnrollmentId == enrollmentId && r.Period.StartsWith("D") && r.Status != ReceivableStatus.Cancelled)
                .ToListAsync())
            .Where(r => BillingCycle.IsKey(r.Period))
            .ToDictionary(r => BillingCycle.Number(r.Period));
        var paid = await Features.Receivables.ComputeTotalsPaidAsync(dues.Values.Concat(monthlies).Select(r => r.Id), db);
        return AssignCoverage(monthlies, dues, paid);
    }

    private static List<string> CoverableMonths(DateOnly countingFrom, DateOnly today)
    {
        var months = new List<string>();
        for (var month = new DateOnly(countingFrom.Year, countingFrom.Month, 1); month <= today || months.Count == 0; month = month.AddMonths(1))
            months.Add(BillingPeriod.Format(month.Year, month.Month));
        return months;
    }

    // Yoklaması yazılan dersin kurs kaydını bulur ve kartını eşitler. Yoklama zaten kaydedilmiş olmalı.
    public static async Task SyncForLessonAsync(AbderaDbContext db, IClock clock, Lesson lesson, Guid? actorId)
    {
        var enrollment = await FindEnrollmentAsync(db, lesson.StudentId, lesson.InstrumentId);
        if (enrollment is null) return;

        try
        {
            await SyncAsync(db, clock, enrollment, actorId);
        }
        catch (DbUpdateException ex) when (ex.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
        {
            // Aynı öğrencinin iki yoklaması aynı anda yazıldı ve ikisi de aynı dönemi açmaya çalıştı -
            // UNIQUE (enrollment_id, period) ikincisini reddetti. Yeniden saymak doğru sonucu verir.
            foreach (var entry in db.ChangeTracker.Entries<Receivable>().Where(e => e.State == EntityState.Added).ToList())
                entry.State = EntityState.Detached;
            foreach (var entry in db.ChangeTracker.Entries<AuditLog>().Where(e => e.State == EntityState.Added).ToList())
                entry.State = EntityState.Detached;
            await SyncAsync(db, clock, enrollment, actorId);
        }
    }

    private static Task<Enrollment?> FindEnrollmentAsync(AbderaDbContext db, Guid studentId, Guid instrumentId) =>
        db.Enrollments
            .Where(e => e.StudentId == studentId && e.InstrumentId == instrumentId && e.CourseKind == CourseKind.Individual)
            .OrderByDescending(e => e.Status == EnrollmentStatus.Active)
            .ThenByDescending(e => e.StartedAt)
            .FirstOrDefaultAsync();

    // Aidata giren ya da geri alınan para da kartı kaydırabilir: hangi aylığın hangi dönemi karşıladığı
    // ödemelere bakar (AssignCoverage). Ödeme kaydedildikten sonra çağrılır; dönemle faturalanmayan
    // kayıtta (grup dersi) bir şey yapmaz.
    public static async Task SyncForEnrollmentAsync(AbderaDbContext db, IClock clock, Guid enrollmentId, Guid? actorId)
    {
        var enrollment = await db.Enrollments.SingleOrDefaultAsync(e => e.Id == enrollmentId);
        if (enrollment is not null) await SyncAsync(db, clock, enrollment, actorId);
    }

    public static async Task SyncAsync(AbderaDbContext db, IClock clock, Enrollment enrollment, Guid? actorId)
    {
        var settings = await BillingSettings.GetCurrentAsync(db);
        if (CountingFrom(enrollment, settings) is not { } countingFrom) return;

        var counted = (await LoadCardLessonsAsync(db, clock, enrollment, countingFrom))
            .Where(lesson => Fills(lesson.Status))
            .ToList();
        var required = BillingCycle.RequiredCycles(counted.Count);
        // Sayaç ayından beri açılmış aylık aidatlar dönemleri sırayla karşılar (AD14): onlara D00n açılmaz.
        var now = clock.UtcNow;
        var today = DateOnly.FromDateTime(clock.ToSchoolLocal(now).Date);
        var coverage = await FindCoverageAsync(db, enrollment.Id, countingFrom, today);

        var cycles = (await db.Receivables
                .Where(r => r.EnrollmentId == enrollment.Id && r.Period.StartsWith("D"))
                .ToListAsync())
            .Where(r => BillingCycle.IsKey(r.Period))
            .ToDictionary(r => BillingCycle.Number(r.Period));

        TuitionPricer? pricer = null;

        for (var number = 1; number <= required; number++)
        {
            if (coverage.ContainsKey(number)) continue;
            var opening = counted[BillingCycle.OpeningLessonIndex(number)];
            var dueDate = opening.Date.AddDays(BillingCycle.DueDays);
            cycles.TryGetValue(number, out var receivable);

            if (receivable is not null && receivable.Status != ReceivableStatus.Cancelled)
            {
                if (receivable.AccruedOn == opening.Date && receivable.AccruedLessonId == opening.LessonId) continue;
                // Tahakkuk işareti AccruedOn: elle yazılmış ders dönemi açtıysa AccruedLessonId boş kalır.
                var wasPrepaid = receivable.AccruedOn is null;
                receivable.MarkAccrued(opening.LessonId, opening.Date, dueDate, today, now);
                db.AuditLogs.Add(AuditLog.Record(
                    actorId, wasPrepaid ? "receivable.cycle_accrued_prepaid" : "receivable.cycle_reaccrued",
                    nameof(Receivable), receivable.Id, now,
                    afterJson: JsonSerializer.Serialize(new
                    {
                        period = receivable.Period,
                        accruedOn = opening.Date,
                        lessonId = opening.LessonId,
                        manualEntryId = opening.EntryId,
                        dueDate = receivable.DueDate,
                    })));
                continue;
            }

            pricer ??= await TuitionPricer.LoadAsync(db);
            // Fiyat snapshot'ı dönemin başladığı günün tarifesiyle donar.
            var priced = pricer.PriceOn(enrollment, opening.Date);
            if (priced is null)
            {
                // Eksik tarife okulun kurulum eksiği; yoklama yazımını düşürmez, dönem tarife
                // tanımlanınca bir sonraki yoklamada (ya da kart ekranındaki yeniden saymada) açılır.
                continue;
            }

            var (rate, breakdown) = priced.Value;
            if (receivable is not null)
            {
                receivable.ReopenCycle(rate.Id, breakdown, rate.Currency, opening.LessonId, opening.Date, dueDate, now);
                db.AuditLogs.Add(AuditLog.Record(
                    actorId, "receivable.cycle_reopened", nameof(Receivable), receivable.Id, now,
                    beforeJson: JsonSerializer.Serialize(new { status = ReceivableStatus.Cancelled.ToString() }),
                    afterJson: CycleJson(receivable, opening)));
                continue;
            }

            var created = Receivable.CreateCycle(
                enrollment.Id, rate.Id, number, breakdown, rate.Currency, dueDate, now, opening.Date, opening.LessonId);
            db.Receivables.Add(created);
            db.AuditLogs.Add(AuditLog.Record(
                actorId, "receivable.cycle_accrued", nameof(Receivable), created.Id, now,
                afterJson: CycleJson(created, opening)));
        }

        // Kartta artık var olmayan dönemler (yoklama Geldi'den Gelmedi'ye düzeltildi), aylık aidatın
        // karşıladığı dönem için açılmış D00n ve peşin tahsilatı geri alınmış, dersi işlenmemiş dönem
        // (AW2): ödemesi kalmayan bu satır kartta görünmez ama raporlarda gecikmiş borç sayılırdı.
        var stale = cycles.Where(pair => (pair.Key > required || coverage.ContainsKey(pair.Key))
            && pair.Value.Status != ReceivableStatus.Cancelled).Select(pair => pair.Value).ToList();
        if (stale.Count > 0)
        {
            var paid = await Features.Receivables.ComputeTotalsPaidAsync(stale.Select(r => r.Id), db);
            foreach (var receivable in stale)
            {
                // Peşin ödenmiş (ya da tutarı bilerek sıfırlanmış) başlamamış dönem olduğu gibi bekler.
                if (receivable.AccruedOn is null && (paid.GetValueOrDefault(receivable.Id) > 0m || receivable.IsSettledAtZero)) continue;
                var before = JsonSerializer.Serialize(new
                {
                    period = receivable.Period,
                    status = receivable.Status.ToString(),
                    accruedOn = receivable.AccruedOn,
                    lessonId = receivable.AccruedLessonId,
                });
                var hasPayment = paid.GetValueOrDefault(receivable.Id) > 0m;
                if (hasPayment) receivable.Unaccrue(now);
                else receivable.Cancel(now);
                db.AuditLogs.Add(AuditLog.Record(
                    actorId, hasPayment ? "receivable.cycle_unaccrued" : "receivable.cycle_cancelled",
                    nameof(Receivable), receivable.Id, now, beforeJson: before,
                    afterJson: JsonSerializer.Serialize(new
                    {
                        status = receivable.Status.ToString(),
                        reason = "Yoklama düzeltmesi, dönem başlangıcı değişikliği, geri alınan ödeme ya da dönemi karşılayan aylık aidat dönemi geri aldı.",
                    })));
            }
        }

        await db.SaveChangesAsync();
    }

    private static string CycleJson(Receivable receivable, CountedLesson opening) => JsonSerializer.Serialize(new
    {
        period = receivable.Period,
        accruedOn = opening.Date,
        lessonId = opening.LessonId,
        manualEntryId = opening.EntryId,
        baseAmount = receivable.BaseAmount,
        discountPercent = receivable.DiscountPercent,
        discountReason = receivable.DiscountReason,
        amount = receivable.Amount,
        currency = receivable.Currency,
        dueDate = receivable.DueDate,
        enrollmentId = receivable.EnrollmentId,
    });
}
