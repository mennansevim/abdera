using System.Net;
using System.Net.Http.Json;
using Abdera.Api.Modules.Attendance.Domain;
using Abdera.Api.Modules.Attendance.Features;
using Abdera.Api.Modules.Auth.Features;
using Abdera.Api.Modules.Billing.Domain;
using Abdera.Api.Modules.Billing.Features;
using Abdera.Api.Modules.People.Domain;
using Abdera.Api.Modules.People.Features;
using Abdera.Api.Modules.Scheduling.Domain;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Abdera.Tests.Integration;

// Dönem (4 ders) tabanlı aidat - docs/10-decisions.md AD. Birebir kayıtta Geldi/Mazeretli her
// yoklama kartın bir satırını doldurur; dönemin ilk dersi işlenince o dönemin aidatı tahakkuk
// eder. Tarife migration ile seed edilir (Birebir 6.000, 1 Eylül 2026'dan itibaren). Testler
// gerçek saatle koştuğu için dersler bugünden geriye kurulur ve geçiş tarihi onlardan öncedir.
public class CycleBillingFlowTests : IClassFixture<AbderaWebApplicationFactory>
{
    private readonly AbderaWebApplicationFactory _factory;

    public CycleBillingFlowTests(AbderaWebApplicationFactory factory)
    {
        _factory = factory;
    }

    private static DateTimeOffset Now => DateTimeOffset.UtcNow;
    private static DateOnly CycleStart => DateOnly.FromDateTime(Now.AddDays(-50).UtcDateTime);

    private async Task<HttpClient> AdminAsync()
    {
        var client = _factory.CreateClient();
        (await client.PostAsJsonAsync("/api/auth/login", new Login.Request("admin@test.local", "Test1234!"))).EnsureSuccessStatusCode();

        // Dönem aidatını bu sınıfın veritabanında aç (şablonda kapalı - AbderaWebApplicationFactory).
        var policy = await ReadAsync<BillingPolicy.PolicyResponse>(await client.GetAsync("/api/billing-policy"));
        if (policy.CycleBillingStartsOn != CycleStart)
        {
            (await client.PutAsJsonAsync("/api/billing-policy", new BillingPolicy.UpdateRequest(
                policy.MultiCourseDiscountPercent, policy.SiblingDiscountPercent, policy.DueDayOfMonth,
                policy.PrepayTiers.Select(tier => new BillingPolicy.TierRequest(tier.MinMonths, tier.Percent)).ToList(),
                CycleStart))).EnsureSuccessStatusCode();
        }
        return client;
    }

    private static async Task<T> ReadAsync<T>(HttpResponseMessage response)
    {
        var body = await response.Content.ReadAsStringAsync();
        Assert.True(response.StatusCode is HttpStatusCode.OK or HttpStatusCode.Created,
            $"Beklenmeyen durum: {(int)response.StatusCode} {response.StatusCode}, gövde: {body}");
        return System.Text.Json.JsonSerializer.Deserialize<T>(body, TestJson.Options)!;
    }

    private record Seeded(Guid StudentId, Guid TeacherId, Guid InstrumentId, Guid EnrollmentId, List<Guid> LessonIds);

    // Kayıt + bugünden geriye, 3 gün arayla `count` geçmiş ders.
    private async Task<Seeded> SeedAsync(HttpClient admin, string name, int count)
    {
        var instruments = await ReadAsync<List<Instruments.InstrumentResponse>>(await admin.GetAsync("/api/instruments"));
        var piano = instruments.Single(instrument => instrument.Code == "PIANO").Id;
        var teacher = (await ReadAsync<Teachers.CreateResponse>(await admin.PostAsJsonAsync(
            "/api/teachers", new Teachers.CreateRequest(name, "Ogretmen", [piano], null)))).Teacher;
        var student = await ReadAsync<Students.StudentResponse>(await admin.PostAsJsonAsync(
            "/api/students", new Students.CreateRequest(name, "Kart", new DateOnly(2014, 1, 1), false)));
        var enrollment = await ReadAsync<Enrollments.EnrollmentResponse>(await admin.PostAsJsonAsync(
            $"/api/students/{student.Id}/enrollments",
            new Enrollments.CreateRequest(teacher.Id, piano, CycleStart, CourseKind.Individual)));

        await using var db = await _factory.CreateDbContextAsync();
        var lessons = Enumerable.Range(0, count)
            .Select(index => Now.AddDays(-40 + index * 3))
            .Select(start => Lesson.CreateMakeup(student.Id, teacher.Id, piano, start, start.AddMinutes(45), Now))
            .ToList();
        db.Lessons.AddRange(lessons);
        await db.SaveChangesAsync();
        return new Seeded(student.Id, teacher.Id, piano, enrollment.Id, lessons.Select(lesson => lesson.Id).ToList());
    }

    private static async Task MarkAsync(HttpClient admin, Guid lessonId, AttendanceStatus status) =>
        (await admin.PostAsJsonAsync($"/api/lessons/{lessonId}/attendance", new MarkAttendance.MarkRequest(status, null)))
            .EnsureSuccessStatusCode();

    private async Task<List<Receivable>> CyclesAsync(Guid enrollmentId)
    {
        await using var db = await _factory.CreateDbContextAsync();
        return (await db.Receivables.AsNoTracking().Where(r => r.EnrollmentId == enrollmentId).ToListAsync())
            .Where(r => BillingCycle.IsKey(r.Period))
            .OrderBy(r => r.Period)
            .ToList();
    }

    private async Task<AttendanceCards.Card> CardAsync(HttpClient admin, Guid enrollmentId)
    {
        var response = await ReadAsync<AttendanceCards.CardsResponse>(await admin.GetAsync("/api/attendance/cards"));
        Assert.Equal(CycleStart, response.CycleBillingStartsOn);
        return response.Cards.Single(card => card.EnrollmentId == enrollmentId);
    }

    [Fact]
    public async Task Each_cycle_accrues_on_its_first_lesson_and_only_present_fills_a_row()
    {
        var admin = await AdminAsync();
        var seeded = await SeedAsync(admin, "Dongu", 7);

        // Kayıt açılınca bu ayın aylık aidatı açılmadı - birebir ders geçiş sonrası dönemle faturalanır.
        await using (var db = await _factory.CreateDbContextAsync())
            Assert.False(await db.Receivables.AnyAsync(r => r.EnrollmentId == seeded.EnrollmentId && !r.Period.StartsWith("D")));

        // 1. ders: 1. dönem tahakkuk eder, vadesi ders gününden 7 gün sonra.
        await MarkAsync(admin, seeded.LessonIds[0], AttendanceStatus.Present);
        var first = Assert.Single(await CyclesAsync(seeded.EnrollmentId));
        Assert.Equal("D001", first.Period);
        Assert.Equal(6000m, first.Amount);
        Assert.Equal(seeded.LessonIds[0], first.AccruedLessonId);
        Assert.Equal(first.AccruedOn!.Value.AddDays(BillingCycle.DueDays), first.DueDate);

        // Yalnızca Geldi satır doldurur: Gelmedi ve Mazeretli kartın altına not düşer (AD13).
        // Mazeretli telafi hakkı doğurur; telafi dersi Geldi işaretlenince o da bir satır doldurur.
        await MarkAsync(admin, seeded.LessonIds[1], AttendanceStatus.Absent);
        await MarkAsync(admin, seeded.LessonIds[2], AttendanceStatus.Excused);
        await MarkAsync(admin, seeded.LessonIds[3], AttendanceStatus.Present);
        await MarkAsync(admin, seeded.LessonIds[4], AttendanceStatus.Present);
        Assert.Equal(3, (await CardAsync(admin, seeded.EnrollmentId)).FilledInCurrent);
        await MarkAsync(admin, seeded.LessonIds[5], AttendanceStatus.Present);
        Assert.Single(await CyclesAsync(seeded.EnrollmentId));
        await using (var db = await _factory.CreateDbContextAsync())
            Assert.True(await db.MakeupCredits.AnyAsync(credit => credit.StudentId == seeded.StudentId));

        // 4/4 doldu ama 1. dönem ödenmedi: kart borcu öne alır.
        var card = await CardAsync(admin, seeded.EnrollmentId);
        Assert.Equal(1, card.CurrentCycle);
        Assert.Equal(4, card.FilledInCurrent);
        Assert.Equal(AttendanceCards.CardState.Unpaid, card.State);
        Assert.Equal(2, card.Cycles[0].Misses.Count);

        // 1. dönem ödenince durum "ödeme bekleniyor" olur.
        await PayAsync(admin, seeded.EnrollmentId, "D001", 6000m);
        card = await CardAsync(admin, seeded.EnrollmentId);
        Assert.Equal(AttendanceCards.CardState.AwaitingPayment, card.State);

        // Sonraki ders 2. dönemi açar.
        await MarkAsync(admin, seeded.LessonIds[6], AttendanceStatus.Present);
        var cycles = await CyclesAsync(seeded.EnrollmentId);
        Assert.Equal(["D001", "D002"], cycles.Select(r => r.Period));
        Assert.Equal(seeded.LessonIds[6], cycles[1].AccruedLessonId);
        await using (var db = await _factory.CreateDbContextAsync())
            Assert.True(await db.AuditLogs.AnyAsync(log => log.Action == "receivable.cycle_accrued" && log.EntityId == cycles[1].Id));
    }

    // K9a: haftada 2 ders alan öğrencinin iki programı aynı kurs kaydına bağlıdır, ikisinin
    // dersleri TEK kartı doldurur - 4 ders (iki hafta) bir dönem aidatı, ikinci kart açılmaz.
    [Fact]
    public async Task Two_weekly_schedules_on_one_enrollment_fill_a_single_card()
    {
        var admin = await AdminAsync();
        var seeded = await SeedAsync(admin, "IkiGun", 0);

        var monday = await ReadAsync<Abdera.Api.Modules.Scheduling.Features.LessonSeriesFeatures.CreateResponse>(
            await admin.PostAsJsonAsync("/api/lesson-series", new Abdera.Api.Modules.Scheduling.Features.LessonSeriesFeatures.CreateRequest(
                seeded.EnrollmentId, DayOfWeek.Monday, new TimeOnly(18, 0), 45, CycleStart, null)));
        var thursday = await ReadAsync<Abdera.Api.Modules.Scheduling.Features.LessonSeriesFeatures.CreateResponse>(
            await admin.PostAsJsonAsync("/api/lesson-series", new Abdera.Api.Modules.Scheduling.Features.LessonSeriesFeatures.CreateRequest(
                seeded.EnrollmentId, DayOfWeek.Thursday, new TimeOnly(16, 0), 45, CycleStart, null)));

        // İki programdan dönüşümlü dört geçmiş ders (seri üretimi bugünden ileriye yazdığı için elle).
        var lessons = new List<Lesson>();
        await using (var db = await _factory.CreateDbContextAsync())
        {
            for (var index = 0; index < 5; index++)
            {
                var seriesId = index % 2 == 0 ? monday.Series.Id : thursday.Series.Id;
                var start = Now.AddDays(-30 + index * 3);
                lessons.Add(Lesson.CreateFromSeries(seriesId, seeded.StudentId, seeded.TeacherId, seeded.InstrumentId, start, start.AddMinutes(45), Now));
            }
            db.Lessons.AddRange(lessons);
            await db.SaveChangesAsync();
        }

        for (var index = 0; index < 4; index++)
            await MarkAsync(admin, lessons[index].Id, AttendanceStatus.Present);

        var first = Assert.Single(await CyclesAsync(seeded.EnrollmentId));
        Assert.Equal("D001", first.Period);
        Assert.Equal(lessons[0].Id, first.AccruedLessonId);
        var card = await CardAsync(admin, seeded.EnrollmentId);
        Assert.Equal(1, card.CurrentCycle);
        Assert.Equal(4, card.FilledInCurrent);

        // 5. ders (öteki programdan) 2. dönemi açar.
        await MarkAsync(admin, lessons[4].Id, AttendanceStatus.Present);
        Assert.Equal(["D001", "D002"], (await CyclesAsync(seeded.EnrollmentId)).Select(r => r.Period));
    }

    [Fact]
    public async Task Correcting_the_opening_lesson_cancels_the_unpaid_cycle_and_marking_it_again_reopens_the_same_row()
    {
        var admin = await AdminAsync();
        var seeded = await SeedAsync(admin, "Duzeltme", 5);
        foreach (var lessonId in seeded.LessonIds) await MarkAsync(admin, lessonId, AttendanceStatus.Present);
        var second = (await CyclesAsync(seeded.EnrollmentId)).Single(r => r.Period == "D002");

        // 5. ders aslında gelinmemiş: 2. dönem geri alınır, ödenmemiş aidat iptal olur (silinmez).
        await MarkAsync(admin, seeded.LessonIds[4], AttendanceStatus.Absent);
        var cancelled = (await CyclesAsync(seeded.EnrollmentId)).Single(r => r.Period == "D002");
        Assert.Equal(second.Id, cancelled.Id);
        Assert.Equal(ReceivableStatus.Cancelled, cancelled.Status);

        // Yeniden Geldi: aynı satır yeniden açılır, ikinci bir D002 oluşmaz.
        await MarkAsync(admin, seeded.LessonIds[4], AttendanceStatus.Present);
        var reopened = (await CyclesAsync(seeded.EnrollmentId)).Single(r => r.Period == "D002");
        Assert.Equal(second.Id, reopened.Id);
        Assert.Equal(ReceivableStatus.Unpaid, reopened.Status);
    }

    // Canlıda Esma Aydın: kartı ödenmiş öğrencinin dersi yanlışlıkla Gelmedi girilmiş (AD19).
    [Fact]
    public async Task Correcting_a_wrong_absence_fills_the_paid_card_and_moves_the_opening_lesson()
    {
        var admin = await AdminAsync();
        var seeded = await SeedAsync(admin, "YanlisGelmedi", 4);
        await MarkAsync(admin, seeded.LessonIds[0], AttendanceStatus.Absent);
        foreach (var lessonId in seeded.LessonIds.Skip(1)) await MarkAsync(admin, lessonId, AttendanceStatus.Present);
        await PayAsync(admin, seeded.EnrollmentId, "D001", 6000m);
        var card = await CardAsync(admin, seeded.EnrollmentId);
        Assert.Equal(3, card.FilledInCurrent);
        Assert.Equal(AttendanceStatus.Absent, Assert.Single(card.Cycles[0].Misses).Status);

        await MarkAsync(admin, seeded.LessonIds[0], AttendanceStatus.Present);

        card = await CardAsync(admin, seeded.EnrollmentId);
        Assert.Equal(4, card.FilledInCurrent);
        Assert.Empty(card.Cycles[0].Misses);
        Assert.Equal(AttendanceCards.CardState.AwaitingPayment, card.State);
        var cycle = Assert.Single(await CyclesAsync(seeded.EnrollmentId));
        Assert.Equal(ReceivableStatus.Paid, cycle.Status);
        Assert.Equal(seeded.LessonIds[0], cycle.AccruedLessonId);
        await using var db = await _factory.CreateDbContextAsync();
        var attendance = await db.LessonAttendances.AsNoTracking().SingleAsync(a => a.LessonId == seeded.LessonIds[0]);
        var audit = await db.AuditLogs.AsNoTracking().SingleAsync(log => log.Action == "lesson.attendance_corrected" && log.EntityId == attendance.Id);
        Assert.Contains("Absent", audit.BeforeJson);
        Assert.Contains("Present", audit.AfterJson);
    }

    [Fact]
    public async Task Correcting_a_lesson_to_absent_does_not_cancel_a_paid_cycle()
    {
        var admin = await AdminAsync();
        var seeded = await SeedAsync(admin, "OdenmisGeriAl", 1);
        await MarkAsync(admin, seeded.LessonIds[0], AttendanceStatus.Present);
        await PayAsync(admin, seeded.EnrollmentId, "D001", 6000m);

        await MarkAsync(admin, seeded.LessonIds[0], AttendanceStatus.Absent);

        var cycle = Assert.Single(await CyclesAsync(seeded.EnrollmentId));
        Assert.Equal(ReceivableStatus.Paid, cycle.Status);
        Assert.Null(cycle.AccruedOn);
    }

    [Fact]
    public async Task A_prepaid_next_cycle_is_accrued_by_its_first_lesson_instead_of_opening_a_new_row()
    {
        var admin = await AdminAsync();
        var seeded = await SeedAsync(admin, "Pesin", 5);
        foreach (var lessonId in seeded.LessonIds.Take(4)) await MarkAsync(admin, lessonId, AttendanceStatus.Present);

        // 1. dönem ve henüz başlamamış 2. dönem aynı ödeme penceresinden birlikte alınır.
        var quote = await ReadAsync<Collections.Quote>(await admin.GetAsync(
            $"/api/enrollments/{seeded.EnrollmentId}/collection-preview?periods=D001&periods=D002&prepay=false&sibling=false&multiCourse=false"));
        Assert.Empty(quote.Blockers);
        await PayAsync(admin, seeded.EnrollmentId, ["D001", "D002"], quote.Total);

        var prepaid = (await CyclesAsync(seeded.EnrollmentId)).Single(r => r.Period == "D002");
        Assert.Null(prepaid.AccruedOn);
        Assert.Equal(ReceivableStatus.Paid, prepaid.Status);
        var card = await CardAsync(admin, seeded.EnrollmentId);
        Assert.Equal(AttendanceCards.CardState.NextPrepaid, card.State);
        // Tahsilat günü iki dönemin de satırına yazılır; ödeme görmemiş dönemde tarih yok.
        var today = DateOnly.FromDateTime(Now.UtcDateTime);
        Assert.All(card.Cycles.Where(cycle => cycle.Number <= 2), cycle => Assert.Equal(today, cycle.Receivable!.PaidOn));

        await MarkAsync(admin, seeded.LessonIds[4], AttendanceStatus.Present);
        var cycles = await CyclesAsync(seeded.EnrollmentId);
        Assert.Equal(2, cycles.Count);
        var accrued = cycles.Single(r => r.Period == "D002");
        Assert.Equal(prepaid.Id, accrued.Id);
        Assert.Equal(seeded.LessonIds[4], accrued.AccruedLessonId);
        Assert.Equal(ReceivableStatus.Paid, accrued.Status);
    }

    [Fact]
    public async Task Lessons_before_the_cycle_start_show_on_the_card_but_neither_count_nor_accrue()
    {
        var admin = await AdminAsync();
        var seeded = await SeedAsync(admin, "Gecis", 2);

        // Kayıt geçişten 10 gün önce başlamış, o arada işlenmiş bir ders var.
        await using (var db = await _factory.CreateDbContextAsync())
        {
            var enrollment = await db.Enrollments.SingleAsync(e => e.Id == seeded.EnrollmentId);
            db.Entry(enrollment).Property(e => e.StartedAt).CurrentValue = CycleStart.AddDays(-10);
            var start = new DateTimeOffset(CycleStart.AddDays(-5).ToDateTime(new TimeOnly(12, 0)), TimeSpan.Zero);
            var before = Lesson.CreateMakeup(seeded.StudentId, seeded.TeacherId, seeded.InstrumentId, start, start.AddMinutes(45), Now);
            db.Lessons.Add(before);
            await db.SaveChangesAsync();
            seeded.LessonIds.Insert(0, before.Id);
        }
        await MarkAsync(admin, seeded.LessonIds[0], AttendanceStatus.Present);
        Assert.Empty(await CyclesAsync(seeded.EnrollmentId));

        var card = await CardAsync(admin, seeded.EnrollmentId);
        Assert.Equal(seeded.LessonIds[0], Assert.Single(card.EarlierLessons).LessonId);
        Assert.Equal(AttendanceCards.CardState.NotStarted, card.State);

        await MarkAsync(admin, seeded.LessonIds[1], AttendanceStatus.Present);
        card = await CardAsync(admin, seeded.EnrollmentId);
        Assert.Equal(1, card.FilledInCurrent);
        Assert.Equal("D001", Assert.Single(await CyclesAsync(seeded.EnrollmentId)).Period);
    }

    private static async Task SetCycleStartAsync(HttpClient admin, Guid enrollmentId, DateOnly? on) =>
        (await admin.PutAsJsonAsync($"/api/attendance/cards/{enrollmentId}/cycle-start", new AttendanceCards.CycleStartRequest(on)))
            .EnsureSuccessStatusCode();

    private async Task<DateOnly> LessonDateAsync(Guid lessonId)
    {
        await using var db = await _factory.CreateDbContextAsync();
        var lesson = await db.Lessons.AsNoTracking().SingleAsync(l => l.Id == lessonId);
        var clock = _factory.Services.GetRequiredService<Abdera.Api.Shared.IClock>();
        return DateOnly.FromDateTime(clock.ToSchoolLocal(lesson.StartAt).Date);
    }

    [Fact]
    public async Task A_mid_month_first_entry_starts_the_count_and_moving_it_re_syncs_the_cycles()
    {
        var admin = await AdminAsync();
        var seeded = await SeedAsync(admin, "Ilkgiris", 5);
        foreach (var lessonId in seeded.LessonIds) await MarkAsync(admin, lessonId, AttendanceStatus.Present);
        Assert.Equal(["D001", "D002"], (await CyclesAsync(seeded.EnrollmentId)).Select(r => r.Period));

        // İlk giriş 2. ders: 1. ders sayılmaz, 4 ders = tek dönem; ödenmemiş D002 iptal olur.
        var firstEntry = await LessonDateAsync(seeded.LessonIds[1]);
        await SetCycleStartAsync(admin, seeded.EnrollmentId, firstEntry);

        var cycles = await CyclesAsync(seeded.EnrollmentId);
        Assert.Equal(seeded.LessonIds[1], cycles.Single(r => r.Period == "D001").AccruedLessonId);
        Assert.Equal(ReceivableStatus.Cancelled, cycles.Single(r => r.Period == "D002").Status);

        var card = await CardAsync(admin, seeded.EnrollmentId);
        Assert.True(card.HasOwnCycleStart);
        Assert.Equal(firstEntry, card.CountingFrom);
        Assert.Equal(4, card.FilledInCurrent);
        Assert.Single(card.EarlierLessons);

        await using var db = await _factory.CreateDbContextAsync();
        Assert.True(await db.AuditLogs.AnyAsync(log => log.Action == "enrollment.cycle_start_set" && log.EntityId == seeded.EnrollmentId));
    }

    [Fact]
    public async Task The_monthly_due_of_the_first_entry_month_counts_as_the_first_cycle()
    {
        var admin = await AdminAsync();
        var seeded = await SeedAsync(admin, "Ekimaidat", 5);
        var firstEntry = await LessonDateAsync(seeded.LessonIds[0]);
        var month = Abdera.Api.Modules.Billing.Domain.BillingPeriod.Format(firstEntry.Year, firstEntry.Month);

        // Geçiş öncesi açılmış aylık aidat (eski kayıt) - doğrudan yazılır, dokunulmadan kalmalı.
        Guid monthlyId;
        await using (var db = await _factory.CreateDbContextAsync())
        {
            var rate = await db.TuitionRates.AsNoTracking().FirstAsync(r => r.CourseKind == CourseKind.Individual);
            var monthly = Receivable.Create(seeded.EnrollmentId, rate.Id, month,
                new TuitionCalculator.Breakdown(6000m, 0m, null, 6000m), "TRY", firstEntry, Now);
            db.Receivables.Add(monthly);
            await db.SaveChangesAsync();
            monthlyId = monthly.Id;
        }

        await SetCycleStartAsync(admin, seeded.EnrollmentId, firstEntry);
        foreach (var lessonId in seeded.LessonIds) await MarkAsync(admin, lessonId, AttendanceStatus.Present);

        // 1. dönem aylık aidatla karşılandı: yalnızca 5. ders 2. dönemi açtı.
        var cycles = await CyclesAsync(seeded.EnrollmentId);
        Assert.Equal("D002", Assert.Single(cycles).Period);
        Assert.Equal(seeded.LessonIds[4], cycles[0].AccruedLessonId);

        var card = await CardAsync(admin, seeded.EnrollmentId);
        Assert.Equal(monthlyId, card.Cycles.Single(cycle => cycle.Number == 1).Receivable!.Id);
        Assert.Equal(12000m, card.UnpaidAmount);

        await using var check = await _factory.CreateDbContextAsync();
        var untouched = await check.Receivables.AsNoTracking().SingleAsync(r => r.Id == monthlyId);
        Assert.Equal(month, untouched.Period);
        Assert.Null(untouched.AccruedOn);
    }

    private DateOnly LocalDay(int daysAgo)
    {
        var clock = _factory.Services.GetRequiredService<Abdera.Api.Shared.IClock>();
        return DateOnly.FromDateTime(clock.ToSchoolLocal(Now).Date).AddDays(-daysAgo);
    }

    private async Task<Guid> AddLessonAsync(Seeded seeded, DateOnly day)
    {
        await using var db = await _factory.CreateDbContextAsync();
        var clock = _factory.Services.GetRequiredService<Abdera.Api.Shared.IClock>();
        var start = LessonGenerator.ToUtcInstant(day, new TimeOnly(15, 0), clock.SchoolTimeZone);
        var lesson = Lesson.CreateMakeup(seeded.StudentId, seeded.TeacherId, seeded.InstrumentId, start, start.AddMinutes(45), Now);
        db.Lessons.Add(lesson);
        await db.SaveChangesAsync();
        return lesson.Id;
    }

    private static Task<HttpResponseMessage> WriteAsync(HttpClient admin, Guid enrollmentId, DateOnly day) =>
        admin.PostAsJsonAsync($"/api/attendance/cards/{enrollmentId}/entries", new AttendanceCards.EntryRequest(day));

    private static async Task<Guid> WrittenIdAsync(HttpResponseMessage response)
    {
        var body = await response.Content.ReadAsStringAsync();
        Assert.True(response.StatusCode == HttpStatusCode.Created, body);
        return System.Text.Json.JsonDocument.Parse(body).RootElement.GetProperty("id").GetGuid();
    }

    [Fact]
    public async Task The_first_hand_written_row_starts_the_card_and_four_rows_accrue_one_due()
    {
        var admin = await AdminAsync();
        var seeded = await SeedAsync(admin, "Elle", 0);
        // Sistemde son iki dersin yoklaması var; öncesini yönetici kâğıttan yazacak.
        var lesson6 = await AddLessonAsync(seeded, LocalDay(6));
        var lesson3 = await AddLessonAsync(seeded, LocalDay(3));
        await MarkAsync(admin, lesson6, AttendanceStatus.Present);
        await MarkAsync(admin, lesson3, AttendanceStatus.Present);

        // İlk yazılan satır sayacı başlatır; 4 satır = tek dönem aidatı, elle satır onu açar.
        var first = await WrittenIdAsync(await WriteAsync(admin, seeded.EnrollmentId, LocalDay(20)));
        await WrittenIdAsync(await WriteAsync(admin, seeded.EnrollmentId, LocalDay(13)));
        var card = await CardAsync(admin, seeded.EnrollmentId);
        Assert.True(card.HasOwnCycleStart);
        Assert.Equal(LocalDay(20), card.CountingFrom);
        Assert.Equal(4, card.FilledInCurrent);
        var due = Assert.Single(await CyclesAsync(seeded.EnrollmentId), r => r.Status != ReceivableStatus.Cancelled);
        Assert.Equal("D001", due.Period);
        Assert.Null(due.AccruedLessonId);
        Assert.Equal(LocalDay(20), due.AccruedOn);

        // Kurallar: geçen ayın 1'inden önce, ileri tarih, aynı gün ve karttaki sistem dersinin günü yazılamaz.
        var today = LocalDay(0);
        var earliest = AttendanceCards.EntriesFrom(today);
        Assert.Equal(earliest, (await ReadAsync<AttendanceCards.CardsResponse>(await admin.GetAsync("/api/attendance/cards"))).EntriesFrom);
        Assert.Equal(HttpStatusCode.BadRequest, (await WriteAsync(admin, seeded.EnrollmentId, earliest.AddDays(-1))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await WriteAsync(admin, seeded.EnrollmentId, today.AddDays(1))).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await WriteAsync(admin, seeded.EnrollmentId, LocalDay(13))).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await WriteAsync(admin, seeded.EnrollmentId, LocalDay(6))).StatusCode);

        // Başlatan satır kaldırılınca sayaç kartta kalan ilk derse kayar.
        (await admin.DeleteAsync($"/api/attendance/cards/entries/{first}")).EnsureSuccessStatusCode();
        card = await CardAsync(admin, seeded.EnrollmentId);
        Assert.Equal(LocalDay(13), card.CountingFrom);
        Assert.Equal(3, card.FilledInCurrent);
        Assert.Equal(LocalDay(13), (await CyclesAsync(seeded.EnrollmentId)).Single(r => r.Period == "D001").AccruedOn);

        // Daha erken bir güne sistemde yoklamalı ders varsa satır açılmaz, sayaç o derse çekilir.
        var lesson27 = await AddLessonAsync(seeded, LocalDay(27));
        await MarkAsync(admin, lesson27, AttendanceStatus.Present);
        Assert.Contains((await CardAsync(admin, seeded.EnrollmentId)).EarlierLessons, lesson => lesson.LessonId == lesson27);
        var moved = await WriteAsync(admin, seeded.EnrollmentId, LocalDay(27));
        Assert.Equal(HttpStatusCode.OK, moved.StatusCode);
        card = await CardAsync(admin, seeded.EnrollmentId);
        Assert.Equal(LocalDay(27), card.CountingFrom);
        Assert.Equal(lesson27, card.Cycles[0].Filled[0].LessonId);
        Assert.Equal(lesson27, (await CyclesAsync(seeded.EnrollmentId)).Single(r => r.Period == "D001").AccruedLessonId);

        await using var db = await _factory.CreateDbContextAsync();
        // Veritabanı testler arasında ortak: yalnızca bu kaydın satırları sayılır.
        var added = await db.AuditLogs.Where(log => log.Action == "attendance.manual_entry_added").Select(log => log.AfterJson).ToListAsync();
        Assert.Equal(2, added.Count(json => json != null && json.Contains(seeded.EnrollmentId.ToString())));
        Assert.True(await db.AuditLogs.AnyAsync(log => log.Action == "attendance.manual_entry_removed" && log.EntityId == first));
        Assert.True(await db.AuditLogs.AnyAsync(log => log.Action == "enrollment.cycle_start_set" && log.EntityId == seeded.EnrollmentId));
    }

    [Fact]
    public async Task Monthly_dues_since_the_card_start_cover_the_cycles_in_order()
    {
        var admin = await AdminAsync();
        var seeded = await SeedAsync(admin, "Gecenay", 0);
        var start = AttendanceCards.EntriesFrom(LocalDay(0)).AddDays(14);
        var lastMonth = BillingPeriod.Format(start.Year, start.Month);
        var thisMonth = BillingPeriod.Format(LocalDay(0).Year, LocalDay(0).Month);

        // Geçiş öncesi geçen ayın aylık aidatı açılmış ve ödenmiş (canlıdaki Eylül aidatı gibi).
        Guid lastMonthlyId;
        await using (var db = await _factory.CreateDbContextAsync())
        {
            var rate = await db.TuitionRates.AsNoTracking().FirstAsync(r => r.CourseKind == CourseKind.Individual);
            var monthly = Receivable.Create(seeded.EnrollmentId, rate.Id, lastMonth, new TuitionCalculator.Breakdown(6000m, 0m, null, 6000m), "TRY", start, Now);
            db.Receivables.Add(monthly);
            await db.SaveChangesAsync();
            lastMonthlyId = monthly.Id;
        }
        await PayAsync(admin, seeded.EnrollmentId, lastMonth, 6000m);

        // 5 ders: 1. dönemi geçen ayın aidatı karşılar, 5. ders 2. dönemi açar.
        for (var day = 0; day < 5; day++) await WrittenIdAsync(await WriteAsync(admin, seeded.EnrollmentId, start.AddDays(day)));
        var second = Assert.Single(await CyclesAsync(seeded.EnrollmentId));
        Assert.Equal("D002", second.Period);

        // Sonradan bu ayın aylık aidatı da bulunursa (aylık üretim önceden açmıştı) 2. dönemi o karşılar:
        // bir sonraki eşitlemede D002 iptal olur, aynı derslere ikinci borç kalmaz.
        Guid thisMonthlyId;
        await using (var db = await _factory.CreateDbContextAsync())
        {
            var rate = await db.TuitionRates.AsNoTracking().FirstAsync(r => r.CourseKind == CourseKind.Individual);
            var monthly = Receivable.Create(seeded.EnrollmentId, rate.Id, thisMonth, new TuitionCalculator.Breakdown(6000m, 0m, null, 6000m), "TRY", LocalDay(0), Now);
            db.Receivables.Add(monthly);
            await db.SaveChangesAsync();
            thisMonthlyId = monthly.Id;
        }
        await WrittenIdAsync(await WriteAsync(admin, seeded.EnrollmentId, start.AddDays(5)));
        Assert.Equal(ReceivableStatus.Cancelled, Assert.Single(await CyclesAsync(seeded.EnrollmentId)).Status);

        var card = await CardAsync(admin, seeded.EnrollmentId);
        var first = card.Cycles.Single(cycle => cycle.Number == 1).Receivable!;
        Assert.Equal(lastMonthlyId, first.Id);
        Assert.Equal(lastMonth, first.Period);
        Assert.NotNull(first.PaidOn);
        Assert.Equal(thisMonthlyId, card.Cycles.Single(cycle => cycle.Number == 2).Receivable!.Id);
        Assert.Equal(6000m, card.UnpaidAmount);

        // Karşılanan dönem "D001" olarak tahsil edilemez; sıradaki dönem 3'tür.
        var quote = await ReadAsync<Collections.Quote>(await admin.GetAsync(
            $"/api/enrollments/{seeded.EnrollmentId}/collection-preview?periods=D001&prepay=false&sibling=false&multiCourse=false"));
        Assert.NotEmpty(quote.Blockers);
        var board = await ReadAsync<List<BillingBoard.BoardRow>>(await admin.GetAsync($"/api/billing/board?year={LocalDay(0).Year}"));
        Assert.Equal(3, board.Single(row => row.EnrollmentId == seeded.EnrollmentId).NextCycleNumber);
    }

    [Fact]
    public async Task A_paid_cycle_due_keeps_its_cycle_and_the_monthly_due_moves_to_the_next()
    {
        var admin = await AdminAsync();
        var seeded = await SeedAsync(admin, "Odenmis", 0);
        var start = AttendanceCards.EntriesFrom(LocalDay(0)).AddDays(14);
        var lastMonth = BillingPeriod.Format(start.Year, start.Month);
        var thisMonth = BillingPeriod.Format(LocalDay(0).Year, LocalDay(0).Month);

        // Geçen ayın aidatı ödenmiş; 5 ders 2. dönemi açtı ve D002 de ödendi (eski kuralla).
        await AddMonthlyAsync(seeded.EnrollmentId, lastMonth, start);
        await PayAsync(admin, seeded.EnrollmentId, lastMonth, 6000m);
        for (var day = 0; day < 5; day++) await WrittenIdAsync(await WriteAsync(admin, seeded.EnrollmentId, start.AddDays(day)));
        await PayAsync(admin, seeded.EnrollmentId, "D002", 6000m);

        // Bu ayın aidatı da açılıp ödenmiş: her 4 ders bir ödeme - üç ödeme 1., 2. ve (peşin) 3. dönemdir.
        var thisMonthlyId = await AddMonthlyAsync(seeded.EnrollmentId, thisMonth, LocalDay(0));
        await PayAsync(admin, seeded.EnrollmentId, thisMonth, 6000m);
        await WrittenIdAsync(await WriteAsync(admin, seeded.EnrollmentId, start.AddDays(5)));

        var d002 = Assert.Single(await CyclesAsync(seeded.EnrollmentId));
        Assert.Equal(ReceivableStatus.Paid, d002.Status);
        Assert.NotNull(d002.AccruedOn);
        var card = await CardAsync(admin, seeded.EnrollmentId);
        Assert.Equal(d002.Id, card.Cycles.Single(cycle => cycle.Number == 2).Receivable!.Id);
        Assert.Equal(thisMonthlyId, card.Cycles.Single(cycle => cycle.Number == 3).Receivable!.Id);
        Assert.Equal(0m, card.UnpaidAmount);

        // 3. dönemin ilk dersi yeni borç açmaz: o dönem bu ayın ödenmiş aidatıdır.
        for (var day = 6; day < 9; day++) await WrittenIdAsync(await WriteAsync(admin, seeded.EnrollmentId, start.AddDays(day)));
        Assert.Single(await CyclesAsync(seeded.EnrollmentId));
    }

    private async Task<Guid> AddMonthlyAsync(Guid enrollmentId, string period, DateOnly dueDate)
    {
        await using var db = await _factory.CreateDbContextAsync();
        var rate = await db.TuitionRates.AsNoTracking().FirstAsync(r => r.CourseKind == CourseKind.Individual);
        var monthly = Receivable.Create(enrollmentId, rate.Id, period, new TuitionCalculator.Breakdown(6000m, 0m, null, 6000m), "TRY", dueDate, Now);
        db.Receivables.Add(monthly);
        await db.SaveChangesAsync();
        return monthly.Id;
    }

    // Kartta "Ödeme al · ₺18.000" yazarken veliye giden hatırlatma yalnızca en eski aidatın 6.000'ini
    // yazıyordu. Mesaj kartın kendi toplamını (aylıkların karşıladığı dönemler + D00n, kısmi ödeme
    // düşülmüş) ve tüm açık dönemleri yazar.
    [Fact]
    public async Task Payment_reminder_states_the_card_unpaid_total_and_every_open_cycle()
    {
        var admin = await AdminAsync();
        var seeded = await SeedAsync(admin, "Hatirlat", 0);
        var start = AttendanceCards.EntriesFrom(LocalDay(0)).AddDays(14);
        var lastMonth = BillingPeriod.Format(start.Year, start.Month);
        var thisMonth = BillingPeriod.Format(LocalDay(0).Year, LocalDay(0).Month);
        await AddMonthlyAsync(seeded.EnrollmentId, lastMonth, start);
        await AddMonthlyAsync(seeded.EnrollmentId, thisMonth, LocalDay(0));
        await AddConsentingGuardianAsync(admin, seeded.StudentId);

        // 9 ders: 1. ve 2. dönemi aylıklar karşılar, 9. ders 3. dönemi (D003) açar.
        for (var day = 0; day < 9; day++) await WrittenIdAsync(await WriteAsync(admin, seeded.EnrollmentId, start.AddDays(day)));
        var third = (await CyclesAsync(seeded.EnrollmentId)).Single(r => r.Period == "D003" && r.Status != ReceivableStatus.Cancelled);
        var payment = new HttpRequestMessage(HttpMethod.Post, $"/api/receivables/{third.Id}/payments")
        {
            Content = JsonContent.Create(new Payments.CreateRequest(1000m, LocalDay(0), PaymentMethod.Cash, null, null)),
        };
        payment.Headers.Add("Idempotency-Key", Guid.NewGuid().ToString("N"));
        (await admin.SendAsync(payment)).EnsureSuccessStatusCode();

        var card = await CardAsync(admin, seeded.EnrollmentId);
        Assert.Equal(17000m, card.UnpaidAmount);
        // Arayüzün hatırlattığı aidat: kartın en eski açık dönemi (attendance-cards.tsx remindTarget).
        var target = card.Cycles.Select(cycle => cycle.Receivable)
            .First(r => r is { AccruedOn: not null } && r.Status is not (ReceivableStatus.Paid or ReceivableStatus.Cancelled))!;

        var preview = await ReadAsync<SendPaymentReminder.PreviewResponse>(
            await admin.GetAsync($"/api/receivables/{target.Id}/reminder-preview"));

        var culture = System.Globalization.CultureInfo.GetCultureInfo("tr-TR");
        Assert.Contains($"{lastMonth}, {thisMonth} ve 3. dönemi aidatı", preview.Body);
        Assert.Contains($"Tutar: {card.UnpaidAmount.ToString("N2", culture)} TRY", preview.Body);
    }

    // Veli paneli aidatı kartın okuduğu gibi gösterir: Ekim'i ödenmiş, D002'si ödenmiş veli Eylül'ü
    // 3. dönemin peşin ücreti olarak taşır. Ham satır "Eylül - Son gün 1 Eylül - Gecikti" diye borç
    // gösteriyordu, kartta ise borç yoktu. Dönem başlayınca aidat görünür, vadesi dönemin ilk
    // dersinden 7 gün sonradır ve açık toplam kartın UnpaidAmount'ıyla aynıdır.
    [Fact]
    public async Task Guardian_billing_reads_covering_monthly_dues_the_way_the_card_does()
    {
        var admin = await AdminAsync();
        var seeded = await SeedAsync(admin, "Velipanel", 0);
        var start = AttendanceCards.EntriesFrom(LocalDay(0)).AddDays(14);
        var lastMonth = BillingPeriod.Format(start.Year, start.Month);
        var thisMonth = BillingPeriod.Format(LocalDay(0).Year, LocalDay(0).Month);

        await AddMonthlyAsync(seeded.EnrollmentId, lastMonth, start);
        await PayAsync(admin, seeded.EnrollmentId, lastMonth, 6000m);
        for (var day = 0; day < 5; day++) await WrittenIdAsync(await WriteAsync(admin, seeded.EnrollmentId, start.AddDays(day)));
        await PayAsync(admin, seeded.EnrollmentId, "D002", 6000m);
        // Bu ayın aidatı açık ve vadesi geçmiş görünüyor, ama 3. dönemi karşılıyor ve o dönem başlamadı.
        var coveringId = await AddMonthlyAsync(seeded.EnrollmentId, thisMonth, LocalDay(20));
        // Sayaç öncesinden kalmış ödenmemiş aylık aidat: kartta yok, veliye de borç diye gitmemeli.
        var before = start.AddMonths(-2);
        var precounterId = await AddMonthlyAsync(seeded.EnrollmentId, BillingPeriod.Format(before.Year, before.Month), before);
        await using (var db = await _factory.CreateDbContextAsync())
        {
            await db.Receivables.Where(r => r.Id == coveringId || r.Id == precounterId)
                .ExecuteUpdateAsync(set => set.SetProperty(r => r.Status, ReceivableStatus.Overdue));
        }
        var phone = await AddConsentingGuardianAsync(admin, seeded.StudentId);
        using var guardian = await LoginAsGuardianAsync(phone);

        var card = await CardAsync(admin, seeded.EnrollmentId);
        Assert.Equal(coveringId, card.Cycles.Single(cycle => cycle.Number == 3).Receivable!.Id);
        Assert.Equal(0m, card.UnpaidAmount);
        AssertSameCard(card, await GuardianCardAsync(guardian, seeded.EnrollmentId), null);
        var rows = await GuardianRowsAsync(guardian, seeded.EnrollmentId);
        Assert.DoesNotContain(rows, row => row.Id == coveringId);
        Assert.DoesNotContain(rows, row => row.Id == precounterId);
        Assert.Equal(0m, OpenTotal(rows));
        Assert.Equal(2, rows.Count(row => row.Status == ReceivableStatus.Paid));
        // Yöneticinin aidat listesi (Gelir ve gider, asistan) de aynı borcu okur; satırlar ve ödemeler durur.
        var dues = await DueRowsAsync(admin, seeded.EnrollmentId);
        Assert.Equal(0m, dues.Sum(row => row.OpenAmount));
        Assert.Contains(dues, row => row.Id == precounterId);
        Assert.Equal(12000m, dues.Sum(row => row.TotalPaid));

        // 9. ders 3. dönemi başlatır: aidat borç olur, vadesi kartınkiyle aynıdır.
        for (var day = 5; day < 9; day++) await WrittenIdAsync(await WriteAsync(admin, seeded.EnrollmentId, start.AddDays(day)));
        card = await CardAsync(admin, seeded.EnrollmentId);
        var third = card.Cycles.Single(cycle => cycle.Number == 3).Receivable!;
        Assert.Equal(coveringId, third.Id);
        Assert.Equal(6000m, card.UnpaidAmount);
        rows = await GuardianRowsAsync(guardian, seeded.EnrollmentId);
        Assert.DoesNotContain(rows, row => row.Id == precounterId);
        var shown = rows.Single(row => row.Id == coveringId);
        Assert.Equal(third.DueDate, shown.DueDate);
        Assert.Equal(third.Status, shown.Status);
        Assert.Equal(card.UnpaidAmount, OpenTotal(rows));
        AssertSameCard(card, await GuardianCardAsync(guardian, seeded.EnrollmentId), third.DueDate);
        dues = await DueRowsAsync(admin, seeded.EnrollmentId);
        var listed = Assert.Single(dues, row => row.OpenAmount > 0m);
        Assert.Equal(coveringId, listed.Id);
        Assert.Equal(card.UnpaidAmount, listed.OpenAmount);
        Assert.Equal(third.DueDate, listed.DueDate);
        Assert.Equal(third.Status, listed.Status);
    }

    private static async Task<List<StudentBilling.DueListItemResponse>> DueRowsAsync(HttpClient admin, Guid enrollmentId) =>
        (await ReadAsync<List<StudentBilling.DueListItemResponse>>(await admin.GetAsync("/api/billing/dues")))
            .Where(row => row.EnrollmentId == enrollmentId).ToList();

    private static decimal OpenTotal(IEnumerable<GuardianPortalData.GuardianReceivableResponse> rows) =>
        rows.Where(row => row.Status is not (ReceivableStatus.Paid or ReceivableStatus.Cancelled))
            .Sum(row => Math.Max(0m, row.Amount - row.TotalPaid));

    // Veli kendi ekranında yöneticinin kartıyla aynı delikleri ve borcu görür (BC).
    private static void AssertSameCard(AttendanceCards.Card expected, GuardianPortalData.GuardianCardResponse? actual, DateOnly? dueDate) =>
        Assert.Equal(new GuardianPortalData.GuardianCardResponse(
            expected.CurrentCycle, expected.FilledInCurrent, expected.State, expected.UnpaidAmount, expected.Currency, dueDate), actual);

    private static async Task<GuardianPortalData.GuardianCardResponse?> GuardianCardAsync(HttpClient guardian, Guid enrollmentId)
    {
        var billing = await ReadAsync<GuardianPortalData.GuardianBillingResponse>(await guardian.GetAsync("/api/guardian/me/billing"));
        return billing.Enrollments.Single(enrollment => enrollment.EnrollmentId == enrollmentId).Card;
    }

    private static async Task<List<GuardianPortalData.GuardianReceivableResponse>> GuardianRowsAsync(HttpClient guardian, Guid enrollmentId)
    {
        var billing = await ReadAsync<GuardianPortalData.GuardianBillingResponse>(await guardian.GetAsync("/api/guardian/me/billing"));
        return billing.Enrollments.Single(enrollment => enrollment.EnrollmentId == enrollmentId).Receivables;
    }

    private async Task<HttpClient> LoginAsGuardianAsync(string rawPhone)
    {
        var client = _factory.CreateClient();
        var otp = await ReadAsync<GuardianAuth.RequestOtpResponse>(
            await client.PostAsJsonAsync("/api/guardian/otp/request", new GuardianAuth.RequestOtpRequest(rawPhone)));
        (await client.PostAsJsonAsync("/api/guardian/otp/verify", new GuardianAuth.VerifyOtpRequest(rawPhone, otp.DebugCode!)))
            .EnsureSuccessStatusCode();
        return client;
    }

    private static async Task<string> AddConsentingGuardianAsync(HttpClient admin, Guid studentId)
    {
        var phone = $"0555{TestPhones.NextDigits()}";
        var guardian = await ReadAsync<Guardians.GuardianResponse>(await admin.PostAsJsonAsync(
            "/api/guardians", new Guardians.CreateRequest("Veli", "Kart", phone)));
        (await admin.PostAsJsonAsync($"/api/students/{studentId}/guardians",
            new LinkGuardianToStudent.Request(guardian.Id, "anne", true))).EnsureSuccessStatusCode();
        (await admin.PatchAsJsonAsync($"/api/guardians/{guardian.Id}",
            new Guardians.UpdateRequest("Veli", "Kart", phone, NotificationConsent: true))).EnsureSuccessStatusCode();
        return phone;
    }

    [Fact]
    public async Task Monthly_dues_are_not_opened_for_an_individual_enrollment_after_the_cycle_start()
    {
        var admin = await AdminAsync();
        var seeded = await SeedAsync(admin, "Aylik", 0);
        var period = TestPeriods.Current(_factory.Services);

        var manual = await admin.PostAsJsonAsync("/api/receivables", new Receivables.CreateRequest(seeded.EnrollmentId, period));
        Assert.Equal(HttpStatusCode.Conflict, manual.StatusCode);

        var quote = await ReadAsync<Collections.Quote>(await admin.GetAsync(
            $"/api/enrollments/{seeded.EnrollmentId}/collection-preview?periods={period}"));
        Assert.NotEmpty(quote.Blockers);

        await using var db = await _factory.CreateDbContextAsync();
        await Abdera.Api.Modules.Billing.Infrastructure.BillingDailyJob.OpenCurrentPeriodAsync(
            db, _factory.Services.GetRequiredService<Abdera.Api.Shared.IClock>());
        Assert.False(await db.Receivables.AnyAsync(r => r.EnrollmentId == seeded.EnrollmentId));
    }

    private static Task PayAsync(HttpClient admin, Guid enrollmentId, string period, decimal total) =>
        PayAsync(admin, enrollmentId, [period], total);

    private static async Task PayAsync(HttpClient admin, Guid enrollmentId, List<string> periods, decimal total)
    {
        var message = new HttpRequestMessage(HttpMethod.Post, $"/api/enrollments/{enrollmentId}/collections")
        {
            Content = JsonContent.Create(new Collections.CreateRequest(
                periods, new Collections.DiscountChoice(false, false, false, null),
                DateOnly.FromDateTime(Now.UtcDateTime), PaymentMethod.Cash, null, ExpectedTotal: total)),
        };
        message.Headers.Add("Idempotency-Key", Guid.NewGuid().ToString("N"));
        var response = await admin.SendAsync(message);
        Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
    }
}
