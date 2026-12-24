using System.Net;
using System.Net.Http.Json;
using Abdera.Api.Modules.Attendance.Domain;
using Abdera.Api.Modules.Attendance.Features;
using Abdera.Api.Modules.Auth.Features;
using Abdera.Api.Modules.Billing.Domain;
using Abdera.Api.Modules.Billing.Features;
using Abdera.Api.Modules.Billing.Infrastructure;
using Abdera.Api.Modules.Messaging.Domain;
using Abdera.Api.Modules.People.Domain;
using Abdera.Api.Modules.People.Features;
using Abdera.Api.Modules.Scheduling.Domain;
using Abdera.Api.Modules.Scheduling.Features;
using Abdera.Api.Shared;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Abdera.Tests.Integration;

// Satış öncesi denetim (docs/10-decisions.md AW): aidat, telafi ve veli panelinin kenar durumları.
// Her test sahada yanlış borç, kayıp hak ya da tahsil edilemeyen dönem doğuran bir yolu kapatır.
public class BillingAndMakeupEdgeCaseFlowTests : IClassFixture<AbderaWebApplicationFactory>
{
    private readonly AbderaWebApplicationFactory _factory;

    public BillingAndMakeupEdgeCaseFlowTests(AbderaWebApplicationFactory factory)
    {
        _factory = factory;
    }

    private static DateTimeOffset Now => DateTimeOffset.UtcNow;
    private static DateOnly CycleStart => DateOnly.FromDateTime(Now.AddDays(-50).UtcDateTime);
    private IClock Clock => _factory.Services.GetRequiredService<IClock>();
    private DateOnly Today => DateOnly.FromDateTime(Clock.ToSchoolLocal(Now).Date);

    private async Task<HttpClient> AdminAsync()
    {
        var client = _factory.CreateClient();
        (await client.PostAsJsonAsync("/api/auth/login", new Login.Request("admin@test.local", "Test1234!"))).EnsureSuccessStatusCode();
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

    private static async Task<Guid> InstrumentAsync(HttpClient admin, string code) =>
        (await ReadAsync<List<Instruments.InstrumentResponse>>(await admin.GetAsync("/api/instruments"))).Single(i => i.Code == code).Id;

    private async Task<Seeded> SeedAsync(
        HttpClient admin, string name, int pastLessons, CourseKind kind = CourseKind.Individual, DateOnly? startedAt = null)
    {
        var piano = await InstrumentAsync(admin, "PIANO");
        var guitar = await InstrumentAsync(admin, "GUITAR");
        var teacher = (await ReadAsync<Teachers.CreateResponse>(await admin.PostAsJsonAsync(
            "/api/teachers", new Teachers.CreateRequest(name, "Ogretmen", [piano, guitar], null)))).Teacher;
        var student = await ReadAsync<Students.StudentResponse>(await admin.PostAsJsonAsync(
            "/api/students", new Students.CreateRequest(name, "Kenar", new DateOnly(2014, 1, 1), false)));
        var enrollment = await ReadAsync<Enrollments.EnrollmentResponse>(await admin.PostAsJsonAsync(
            $"/api/students/{student.Id}/enrollments",
            new Enrollments.CreateRequest(teacher.Id, piano, startedAt ?? CycleStart, kind)));

        await using var db = await _factory.CreateDbContextAsync();
        var lessons = Enumerable.Range(0, pastLessons)
            .Select(index => Now.AddDays(-40 + index * 3))
            .Select(start => Lesson.CreateMakeup(student.Id, teacher.Id, piano, start, start.AddMinutes(45), Now))
            .ToList();
        db.Lessons.AddRange(lessons);
        await db.SaveChangesAsync();
        return new Seeded(student.Id, teacher.Id, piano, enrollment.Id, lessons.Select(lesson => lesson.Id).ToList());
    }

    // Seride üretilmiş gibi normal (telafi olmayan) bir ders: iptal ve katılım kuralları bunun üstünde çalışır.
    private async Task<Guid> AddNormalLessonAsync(Seeded seeded, DateTimeOffset start)
    {
        await using var db = await _factory.CreateDbContextAsync();
        var lesson = Lesson.CreateMakeup(seeded.StudentId, seeded.TeacherId, seeded.InstrumentId, start, start.AddMinutes(45), Now);
        db.Lessons.Add(lesson);
        await db.SaveChangesAsync();
        await db.Lessons.Where(l => l.Id == lesson.Id).ExecuteUpdateAsync(set => set.SetProperty(l => l.Status, LessonStatus.Normal));
        return lesson.Id;
    }

    private static async Task MarkAsync(HttpClient admin, Guid lessonId, AttendanceStatus status)
    {
        var response = await admin.PostAsJsonAsync($"/api/lessons/{lessonId}/attendance", new MarkAttendance.MarkRequest(status, null));
        Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
    }

    private static Task<HttpResponseMessage> CollectAsync(HttpClient admin, Guid enrollmentId, List<string> periods, decimal total)
    {
        var message = new HttpRequestMessage(HttpMethod.Post, $"/api/enrollments/{enrollmentId}/collections")
        {
            Content = JsonContent.Create(new Collections.CreateRequest(
                periods, new Collections.DiscountChoice(false, false, false, null),
                DateOnly.FromDateTime(Now.UtcDateTime), PaymentMethod.Cash, null, ExpectedTotal: total)),
        };
        message.Headers.Add("Idempotency-Key", Guid.NewGuid().ToString("N"));
        return admin.SendAsync(message);
    }

    private static async Task PayAsync(HttpClient admin, Guid enrollmentId, string period, decimal total)
    {
        var response = await CollectAsync(admin, enrollmentId, [period], total);
        Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
    }

    private async Task<List<Receivable>> ReceivablesAsync(Guid enrollmentId)
    {
        await using var db = await _factory.CreateDbContextAsync();
        return await db.Receivables.AsNoTracking().Where(r => r.EnrollmentId == enrollmentId).OrderBy(r => r.Period).ToListAsync();
    }

    private static async Task<AttendanceCards.Card> CardAsync(HttpClient admin, Guid enrollmentId) =>
        (await ReadAsync<AttendanceCards.CardsResponse>(await admin.GetAsync("/api/attendance/cards")))
            .Cards.Single(card => card.EnrollmentId == enrollmentId);

    private async Task<Guid> AddMonthlyAsync(Guid enrollmentId, string period, DateOnly dueDate, CourseKind kind = CourseKind.Individual)
    {
        await using var db = await _factory.CreateDbContextAsync();
        var rate = await db.TuitionRates.AsNoTracking().FirstAsync(r => r.CourseKind == kind);
        var monthly = Receivable.Create(enrollmentId, rate.Id, period, new TuitionCalculator.Breakdown(6000m, 0m, null, 6000m), "TRY", dueDate, Now);
        db.Receivables.Add(monthly);
        await db.SaveChangesAsync();
        return monthly.Id;
    }

    private async Task<HttpClient> GuardianOfAsync(HttpClient admin, Guid studentId, bool consent = false)
    {
        var phone = $"0555{TestPhones.NextDigits()}";
        var guardian = await ReadAsync<Guardians.GuardianResponse>(await admin.PostAsJsonAsync(
            "/api/guardians", new Guardians.CreateRequest("Veli", "Kenar", phone)));
        (await admin.PostAsJsonAsync($"/api/students/{studentId}/guardians",
            new LinkGuardianToStudent.Request(guardian.Id, "anne", true))).EnsureSuccessStatusCode();
        if (!consent)
            (await admin.PatchAsJsonAsync($"/api/guardians/{guardian.Id}",
                new Guardians.UpdateRequest("Veli", "Kenar", phone, NotificationConsent: false))).EnsureSuccessStatusCode();
        var client = _factory.CreateClient();
        var otp = await ReadAsync<GuardianAuth.RequestOtpResponse>(
            await client.PostAsJsonAsync("/api/guardian/otp/request", new GuardianAuth.RequestOtpRequest(phone)));
        (await client.PostAsJsonAsync("/api/guardian/otp/verify", new GuardianAuth.VerifyOtpRequest(phone, otp.DebugCode!)))
            .EnsureSuccessStatusCode();
        return client;
    }

    private static async Task<List<GuardianPortalData.GuardianReceivableResponse>> GuardianRowsAsync(HttpClient guardian, Guid enrollmentId) =>
        (await ReadAsync<GuardianPortalData.GuardianBillingResponse>(await guardian.GetAsync("/api/guardian/me/billing")))
            .Enrollments.Single(enrollment => enrollment.EnrollmentId == enrollmentId).Receivables;

    private static async Task<List<MakeupCredits.CreditResponse>> CreditsAsync(HttpClient admin, Guid studentId) =>
        await ReadAsync<List<MakeupCredits.CreditResponse>>(await admin.GetAsync($"/api/students/{studentId}/makeup-credits"));

    private async Task CorrectPaymentAsync(HttpClient admin, Guid receivableId, decimal amount)
    {
        await using var db = await _factory.CreateDbContextAsync();
        var paymentId = await db.Payments.Where(p => p.ReceivableId == receivableId).Select(p => p.Id).SingleAsync();
        var response = await admin.PostAsJsonAsync($"/api/payments/{paymentId}/corrections",
            new PaymentCorrections.CreateRequest(amount, "Yanlış kayda işlendi"));
        Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
    }

    // --- Aidat -------------------------------------------------------------------------------

    [Fact]
    public async Task A_cycle_cancelled_by_an_attendance_correction_can_still_be_collected_in_advance()
    {
        var admin = await AdminAsync();
        var seeded = await SeedAsync(admin, "IptalDonem", 5);
        foreach (var lessonId in seeded.LessonIds) await MarkAsync(admin, lessonId, AttendanceStatus.Present);
        await MarkAsync(admin, seeded.LessonIds[4], AttendanceStatus.Absent);
        await PayAsync(admin, seeded.EnrollmentId, "D001", 6000m);
        Assert.Equal(ReceivableStatus.Cancelled, (await ReceivablesAsync(seeded.EnrollmentId)).Single(r => r.Period == "D002").Status);

        // Kart sıradaki dönem için "D002" gönderir (attendance-cards.tsx collectTarget).
        var quote = await ReadAsync<Collections.Quote>(await admin.GetAsync(
            $"/api/enrollments/{seeded.EnrollmentId}/collection-preview?periods=D002&prepay=false&sibling=false&multiCourse=false"));
        Assert.Empty(quote.Blockers);
        Assert.Equal(6000m, quote.Total);
        await PayAsync(admin, seeded.EnrollmentId, "D002", 6000m);

        var prepaid = (await ReceivablesAsync(seeded.EnrollmentId)).Single(r => r.Period == "D002");
        Assert.Equal(ReceivableStatus.Paid, prepaid.Status);
        Assert.Null(prepaid.AccruedOn);

        // Dönemin ilk dersi işlenince aynı satır tahakkuk eder, ikinci borç açılmaz.
        await MarkAsync(admin, seeded.LessonIds[4], AttendanceStatus.Present);
        var accrued = (await ReceivablesAsync(seeded.EnrollmentId)).Single(r => r.Period == "D002");
        Assert.Equal(prepaid.Id, accrued.Id);
        Assert.Equal(ReceivableStatus.Paid, accrued.Status);
        Assert.Equal(seeded.LessonIds[4], accrued.AccruedLessonId);
    }

    [Fact]
    public async Task Undoing_a_prepaid_payment_leaves_no_phantom_debt_for_a_cycle_that_has_not_started()
    {
        var admin = await AdminAsync();
        var seeded = await SeedAsync(admin, "PesinGeri", 4);
        foreach (var lessonId in seeded.LessonIds) await MarkAsync(admin, lessonId, AttendanceStatus.Present);
        await PayAsync(admin, seeded.EnrollmentId, "D001", 6000m);
        await PayAsync(admin, seeded.EnrollmentId, "D002", 6000m);
        var second = (await ReceivablesAsync(seeded.EnrollmentId)).Single(r => r.Period == "D002");

        await CorrectPaymentAsync(admin, second.Id, 0m);

        // Dersi işlenmemiş dönemin parası geri alındı: borç kalmaz (kart da göstermiyor), satır silinmez.
        Assert.Equal(ReceivableStatus.Cancelled, (await ReceivablesAsync(seeded.EnrollmentId)).Single(r => r.Period == "D002").Status);
        Assert.Equal(0m, (await CardAsync(admin, seeded.EnrollmentId)).UnpaidAmount);
        // Doğru tahsilat yeniden alınabilir.
        await PayAsync(admin, seeded.EnrollmentId, "D002", 6000m);
        Assert.Equal(ReceivableStatus.Paid, (await ReceivablesAsync(seeded.EnrollmentId)).Single(r => r.Period == "D002").Status);
    }

    [Fact]
    public async Task Undoing_a_cycle_payment_re_syncs_the_monthly_coverage_instead_of_leaving_two_debts()
    {
        var admin = await AdminAsync();
        var seeded = await SeedAsync(admin, "KapsamGeri", 5);
        var first = await AddMonthlyAsync(seeded.EnrollmentId, BillingPeriod.Format(CycleStart.Year, CycleStart.Month), CycleStart);
        foreach (var lessonId in seeded.LessonIds) await MarkAsync(admin, lessonId, AttendanceStatus.Present);
        await PayAsync(admin, seeded.EnrollmentId, BillingPeriod.Format(CycleStart.Year, CycleStart.Month), 6000m);
        await PayAsync(admin, seeded.EnrollmentId, "D002", 6000m);
        await AddMonthlyAsync(seeded.EnrollmentId, BillingPeriod.Format(Today.Year, Today.Month), Today);
        Assert.Equal(0m, (await CardAsync(admin, seeded.EnrollmentId)).UnpaidAmount);

        await CorrectPaymentAsync(admin, (await ReceivablesAsync(seeded.EnrollmentId)).Single(r => r.Period == "D002").Id, 0m);

        // Ödenmemiş D002'nin yerini açık aylık aidat alır (AD14): kart tek borç gösterir, tabloda da tek borç olmalı.
        var card = await CardAsync(admin, seeded.EnrollmentId);
        Assert.Equal(6000m, card.UnpaidAmount);
        var open = (await ReceivablesAsync(seeded.EnrollmentId))
            .Where(r => r.Status is not (ReceivableStatus.Paid or ReceivableStatus.Cancelled)).ToList();
        Assert.Equal(card.Cycles.Single(cycle => cycle.Number == 2).Receivable!.Id, Assert.Single(open).Id);
        Assert.NotEqual(first, open[0].Id);
    }

    [Fact]
    public async Task The_monthly_run_does_not_bill_a_group_course_before_the_month_it_starts()
    {
        var admin = await AdminAsync();
        var nextMonth = new DateOnly(Today.Year, Today.Month, 1).AddMonths(1);
        var seeded = await SeedAsync(admin, "GelecekGrup", 0, CourseKind.Group, nextMonth.AddDays(4));
        Assert.Empty(await ReceivablesAsync(seeded.EnrollmentId));

        await using var db = await _factory.CreateDbContextAsync();
        await BillingDailyJob.OpenCurrentPeriodAsync(db, Clock);

        Assert.Empty(await ReceivablesAsync(seeded.EnrollmentId));
        var plan = await ReadAsync<MonthlyDueRun.PlanResponse>(await admin.GetAsync(
            $"/api/receivables/monthly-run?period={BillingPeriod.Format(Today.Year, Today.Month)}"));
        Assert.DoesNotContain(plan.Ready, row => row.EnrollmentId == seeded.EnrollmentId);
        // Başladığı ay gelince aidatı açılır.
        var next = await ReadAsync<MonthlyDueRun.PlanResponse>(await admin.GetAsync(
            $"/api/receivables/monthly-run?period={BillingPeriod.Format(nextMonth.Year, nextMonth.Month)}"));
        Assert.Contains(next.Ready, row => row.EnrollmentId == seeded.EnrollmentId);
    }

    [Fact]
    public async Task A_due_with_money_on_it_cannot_be_cancelled_and_a_cancellation_is_audited()
    {
        var admin = await AdminAsync();
        var seeded = await SeedAsync(admin, "IptalPara", 0, CourseKind.Group);
        var due = Assert.Single(await ReceivablesAsync(seeded.EnrollmentId));
        var payment = new HttpRequestMessage(HttpMethod.Post, $"/api/receivables/{due.Id}/payments")
        {
            Content = JsonContent.Create(new Payments.CreateRequest(1000m, Today, PaymentMethod.Cash, null, null)),
        };
        payment.Headers.Add("Idempotency-Key", Guid.NewGuid().ToString("N"));
        (await admin.SendAsync(payment)).EnsureSuccessStatusCode();

        Assert.Equal(HttpStatusCode.Conflict, (await admin.PostAsync($"/api/receivables/{due.Id}/cancel", null)).StatusCode);
        Assert.Equal(ReceivableStatus.Partial, Assert.Single(await ReceivablesAsync(seeded.EnrollmentId)).Status);

        await CorrectPaymentAsync(admin, due.Id, 0m);
        (await admin.PostAsync($"/api/receivables/{due.Id}/cancel", null)).EnsureSuccessStatusCode();
        await using var db = await _factory.CreateDbContextAsync();
        Assert.True(await db.AuditLogs.AnyAsync(log => log.Action == "receivable.cancelled" && log.EntityId == due.Id && log.ActorUserId != null));
    }

    [Fact]
    public async Task A_payment_of_zero_or_less_is_a_validation_error_not_a_server_error()
    {
        var admin = await AdminAsync();
        var seeded = await SeedAsync(admin, "SifirOdeme", 0, CourseKind.Group);
        var due = Assert.Single(await ReceivablesAsync(seeded.EnrollmentId));
        foreach (var amount in new[] { 0m, -50m })
        {
            var payment = new HttpRequestMessage(HttpMethod.Post, $"/api/receivables/{due.Id}/payments")
            {
                Content = JsonContent.Create(new Payments.CreateRequest(amount, Today, PaymentMethod.Cash, null, null)),
            };
            payment.Headers.Add("Idempotency-Key", Guid.NewGuid().ToString("N"));
            Assert.Equal(HttpStatusCode.BadRequest, (await admin.SendAsync(payment)).StatusCode);
        }
    }

    [Fact]
    public async Task A_fully_discounted_student_never_owes_or_becomes_overdue()
    {
        var admin = await AdminAsync();
        var seeded = await SeedAsync(admin, "Burslu", 5);
        (await admin.PatchAsJsonAsync($"/api/students/{seeded.StudentId}/enrollments/{seeded.EnrollmentId}",
            new Enrollments.UpdateRequest(null, 100m, "Burs"))).EnsureSuccessStatusCode();
        foreach (var lessonId in seeded.LessonIds) await MarkAsync(admin, lessonId, AttendanceStatus.Present);

        await using (var db = await _factory.CreateDbContextAsync()) await BillingDailyJob.MarkOverdueAsync(db, Clock);

        var dues = await ReceivablesAsync(seeded.EnrollmentId);
        Assert.Equal(2, dues.Count);
        Assert.All(dues, due => Assert.Equal((0m, ReceivableStatus.Paid), (due.Amount, due.Status)));
        using var guardian = await GuardianOfAsync(admin, seeded.StudentId);
        Assert.All(await GuardianRowsAsync(guardian, seeded.EnrollmentId), row => Assert.Equal(ReceivableStatus.Paid, row.Status));
    }

    [Fact]
    public async Task Giving_a_full_scholarship_closes_the_open_dues_and_removing_it_reopens_them()
    {
        var admin = await AdminAsync();
        var seeded = await SeedAsync(admin, "BursSonra", 1);
        await MarkAsync(admin, seeded.LessonIds[0], AttendanceStatus.Present);
        Task<HttpResponseMessage> DiscountAsync(decimal? percent) => admin.PatchAsJsonAsync(
            $"/api/students/{seeded.StudentId}/enrollments/{seeded.EnrollmentId}", new Enrollments.UpdateRequest(null, percent, "Burs"));

        (await DiscountAsync(100m)).EnsureSuccessStatusCode();
        var due = Assert.Single(await ReceivablesAsync(seeded.EnrollmentId));
        Assert.Equal((0m, ReceivableStatus.Paid), (due.Amount, due.Status));

        (await DiscountAsync(null)).EnsureSuccessStatusCode();
        due = Assert.Single(await ReceivablesAsync(seeded.EnrollmentId));
        Assert.Equal(6000m, due.Amount);
        Assert.NotEqual(ReceivableStatus.Paid, due.Status);
    }

    [Fact]
    public async Task Guardian_of_an_ended_course_sees_the_same_debt_the_card_showed()
    {
        var admin = await AdminAsync();
        var seeded = await SeedAsync(admin, "BitenKurs", 5);
        var monthly = BillingPeriod.Format(CycleStart.Year, CycleStart.Month);
        await AddMonthlyAsync(seeded.EnrollmentId, monthly, CycleStart);
        // Bu ayın aidatı 2. dönemi karşılıyor; o dönem başlamadan kurs bitiyor.
        var unstarted = await AddMonthlyAsync(seeded.EnrollmentId, BillingPeriod.Format(Today.Year, Today.Month), Today.AddDays(-5));
        foreach (var lessonId in seeded.LessonIds.Take(3)) await MarkAsync(admin, lessonId, AttendanceStatus.Present);
        await PayAsync(admin, seeded.EnrollmentId, monthly, 6000m);
        using var guardian = await GuardianOfAsync(admin, seeded.StudentId);
        Assert.Equal(0m, (await CardAsync(admin, seeded.EnrollmentId)).UnpaidAmount);
        Assert.DoesNotContain(await GuardianRowsAsync(guardian, seeded.EnrollmentId), row => row.Id == unstarted);

        (await admin.DeleteAsync($"/api/students/{seeded.StudentId}/enrollments/{seeded.EnrollmentId}")).EnsureSuccessStatusCode();

        var rows = await GuardianRowsAsync(guardian, seeded.EnrollmentId);
        Assert.DoesNotContain(rows, row => row.Id == unstarted);
        Assert.Single(rows, row => row.Status == ReceivableStatus.Paid);
    }

    [Fact]
    public async Task Prepay_plan_refuses_an_overdue_month_that_already_has_a_partial_payment()
    {
        var admin = await AdminAsync();
        var seeded = await SeedAsync(admin, "KismiPesin", 0, CourseKind.Group);
        var due = Assert.Single(await ReceivablesAsync(seeded.EnrollmentId));
        var payment = new HttpRequestMessage(HttpMethod.Post, $"/api/receivables/{due.Id}/payments")
        {
            Content = JsonContent.Create(new Payments.CreateRequest(1000m, Today, PaymentMethod.Cash, null, null)),
        };
        payment.Headers.Add("Idempotency-Key", Guid.NewGuid().ToString("N"));
        (await admin.SendAsync(payment)).EnsureSuccessStatusCode();
        await using (var db = await _factory.CreateDbContextAsync())
            await db.Receivables.Where(r => r.Id == due.Id).ExecuteUpdateAsync(set => set.SetProperty(r => r.Status, ReceivableStatus.Overdue));

        var response = await admin.PostAsJsonAsync($"/api/enrollments/{seeded.EnrollmentId}/prepay-plans", new
        {
            startPeriod = due.Period, months = 2, paymentDate = Today, method = "Cash",
        });
        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        await using var check = await _factory.CreateDbContextAsync();
        Assert.Equal(1, await check.Payments.CountAsync(p => p.ReceivableId == due.Id));
    }

    // --- Telafi ------------------------------------------------------------------------------

    [Fact]
    public async Task A_makeup_credit_can_only_be_used_for_the_instrument_it_was_earned_on()
    {
        var admin = await AdminAsync();
        var seeded = await SeedAsync(admin, "BaskaCalgi", 0);
        var guitar = await InstrumentAsync(admin, "GUITAR");
        await ReadAsync<Enrollments.EnrollmentResponse>(await admin.PostAsJsonAsync(
            $"/api/students/{seeded.StudentId}/enrollments", new Enrollments.CreateRequest(seeded.TeacherId, guitar, CycleStart, CourseKind.Individual)));
        var source = await AddNormalLessonAsync(seeded, Now.AddDays(3));
        (await admin.PostAsJsonAsync($"/api/lessons/{source}/cancel",
            new CancelLesson.Request(CancelLesson.CancelledBy.School, "Tatil"))).EnsureSuccessStatusCode();
        var credit = Assert.Single(await CreditsAsync(admin, seeded.StudentId));
        var start = LessonGenerator.ToUtcInstant(Today.AddDays(8), new TimeOnly(11, 0), Clock.SchoolTimeZone);

        var asGuitar = await admin.PostAsJsonAsync($"/api/makeup-credits/{credit.Id}/use",
            new MakeupCredits.UseRequest(seeded.TeacherId, guitar, start, 45));
        Assert.Equal(HttpStatusCode.BadRequest, asGuitar.StatusCode);
        Assert.Equal(MakeupCreditStatus.Available, Assert.Single(await CreditsAsync(admin, seeded.StudentId)).Status);

        var asPiano = await admin.PostAsJsonAsync($"/api/makeup-credits/{credit.Id}/use",
            new MakeupCredits.UseRequest(seeded.TeacherId, seeded.InstrumentId, start, 45));
        Assert.Equal(HttpStatusCode.OK, asPiano.StatusCode);
    }

    [Fact]
    public async Task Two_simultaneous_cancellations_earn_a_single_makeup_credit()
    {
        var admin = await AdminAsync();
        for (var round = 0; round < 5; round++)
        {
            var seeded = await SeedAsync(admin, $"CiftIptal{round}", 0);
            var lessonId = await AddNormalLessonAsync(seeded, Now.AddDays(3));
            var responses = await Task.WhenAll(Enumerable.Range(0, 6).Select(_ => admin.PostAsJsonAsync(
                $"/api/lessons/{lessonId}/cancel", new CancelLesson.Request(CancelLesson.CancelledBy.School, "Tatil"))));
            Assert.Single(responses, response => response.StatusCode == HttpStatusCode.OK);
            Assert.Single(await CreditsAsync(admin, seeded.StudentId));
        }
    }

    [Fact]
    public async Task Two_simultaneous_group_day_cancellations_earn_each_member_a_single_credit()
    {
        var admin = await AdminAsync();
        var art = await InstrumentAsync(admin, "ART");
        var teacher = (await ReadAsync<Teachers.CreateResponse>(await admin.PostAsJsonAsync(
            "/api/teachers", new Teachers.CreateRequest("CiftGrup", "Ressam", [art], null)))).Teacher;
        var firstDay = Today.AddDays(2);
        var group = await ReadAsync<LessonGroups.LessonGroupResponse>(await admin.PostAsJsonAsync("/api/lesson-groups",
            new LessonGroups.CreateRequest("Cift Iptal", teacher.Id, art, firstDay.DayOfWeek, new TimeOnly(14, 0), firstDay)));
        var members = new List<Guid>();
        for (var i = 0; i < 3; i++)
        {
            var student = await ReadAsync<Students.StudentResponse>(await admin.PostAsJsonAsync(
                "/api/students", new Students.CreateRequest($"CiftGrup{i}", "Kenar", new DateOnly(2015, 3, 3), false)));
            await ReadAsync<LessonGroups.AddMemberResponse>(await admin.PostAsJsonAsync(
                $"/api/lesson-groups/{group.Id}/members", new LessonGroups.AddMemberRequest(student.Id)));
            members.Add(student.Id);
        }
        await using var db = await _factory.CreateDbContextAsync();
        var days = await db.Lessons.AsNoTracking().Where(l => members.Contains(l.StudentId))
            .Select(l => l.StartAt).Distinct().OrderBy(start => start).Take(3).ToListAsync();
        Assert.NotEmpty(days);

        for (var round = 0; round < days.Count; round++)
        {
            var responses = await Task.WhenAll(Enumerable.Range(0, 6).Select(_ => admin.PostAsJsonAsync(
                $"/api/lesson-groups/{group.Id}/cancel-day", new LessonGroups.CancelDayRequest(days[round], GrantMakeupCredit: true, "Tatil"))));
            Assert.Single(responses, response => response.StatusCode == HttpStatusCode.OK);
            Assert.Equal(5, responses.Count(response => response.StatusCode == HttpStatusCode.Conflict));
            foreach (var studentId in members)
                Assert.Equal(round + 1, (await CreditsAsync(admin, studentId)).Count);
        }
    }

    [Fact]
    public async Task Two_simultaneous_approvals_move_the_lesson_once()
    {
        var admin = await AdminAsync();
        for (var round = 0; round < 5; round++)
        {
            var seeded = await SeedAsync(admin, $"CiftOnay{round}", 0);
            var start = Now.AddDays(3);
            var lessonId = await AddNormalLessonAsync(seeded, start);
            var request = await ReadAsync<ChangeRequests.ChangeRequestResponse>(await admin.PostAsJsonAsync(
                $"/api/lessons/{lessonId}/change-requests",
                new ChangeRequests.CreateRequest("Öğretmen izinli", start.AddDays(1), start.AddDays(1).AddMinutes(45))));

            var responses = await Task.WhenAll(Enumerable.Range(0, 6).Select(_ =>
                admin.PostAsync($"/api/change-requests/{request.Id}/approve", null)));
            Assert.Single(responses, response => response.StatusCode == HttpStatusCode.OK);
            Assert.Equal(5, responses.Count(response => response.StatusCode == HttpStatusCode.Conflict));

            await using var db = await _factory.CreateDbContextAsync();
            Assert.Equal(1, await db.Lessons.CountAsync(l => l.StudentId == seeded.StudentId && l.Status == LessonStatus.Normal));
        }
    }

    [Fact]
    public async Task The_frozen_row_of_a_moved_lesson_can_neither_be_cancelled_nor_marked()
    {
        var admin = await AdminAsync();
        var seeded = await SeedAsync(admin, "TasinmisSatir", 0);
        var lessonId = await AddNormalLessonAsync(seeded, Now.AddHours(-3));
        var moved = await ReadAsync<UpdateLesson.Response>(await admin.PatchAsJsonAsync($"/api/lessons/{lessonId}",
            new UpdateLesson.Request(seeded.StudentId, seeded.TeacherId, Now.AddHours(-2), 45, LessonStatus.Normal)));

        // Eski sekmede açık kalan ekran donmuş satıra işlem gönderebilir.
        var cancel = await admin.PostAsJsonAsync($"/api/lessons/{lessonId}/cancel",
            new CancelLesson.Request(CancelLesson.CancelledBy.School, null));
        Assert.Equal(HttpStatusCode.Conflict, cancel.StatusCode);
        var mark = await admin.PostAsJsonAsync($"/api/lessons/{lessonId}/attendance",
            new MarkAttendance.MarkRequest(AttendanceStatus.Present, null));
        Assert.Equal(HttpStatusCode.Conflict, mark.StatusCode);
        Assert.Empty(await CreditsAsync(admin, seeded.StudentId));

        await MarkAsync(admin, moved.LessonId, AttendanceStatus.Present);
        Assert.Equal(1, (await CardAsync(admin, seeded.EnrollmentId)).FilledInCurrent);
    }

    [Fact]
    public async Task Undoing_a_makeup_whose_source_lesson_was_corrected_to_present_does_not_return_the_credit()
    {
        var admin = await AdminAsync();
        var seeded = await SeedAsync(admin, "KaynakGeldi", 0);
        var source = await AddNormalLessonAsync(seeded, Now.AddDays(-2));
        await MarkAsync(admin, source, AttendanceStatus.Excused);
        var credit = Assert.Single(await CreditsAsync(admin, seeded.StudentId));
        var start = LessonGenerator.ToUtcInstant(Today.AddDays(6), new TimeOnly(11, 0), Clock.SchoolTimeZone);
        var used = await ReadAsync<MakeupCredits.UseResponse>(await admin.PostAsJsonAsync($"/api/makeup-credits/{credit.Id}/use",
            new MakeupCredits.UseRequest(seeded.TeacherId, seeded.InstrumentId, start, 45)));

        // Aslında derse gelmiş: yoklama düzeltilir, gereksiz telafi geri alınır.
        await MarkAsync(admin, source, AttendanceStatus.Present);
        var undo = await ReadAsync<CancelLesson.Response>(await admin.PostAsJsonAsync($"/api/lessons/{used.NewLessonId}/cancel",
            new CancelLesson.Request(CancelLesson.CancelledBy.School, null)));

        Assert.False(undo.MakeupCreditReturned);
        Assert.Equal(MakeupCreditStatus.Revoked, Assert.Single(await CreditsAsync(admin, seeded.StudentId)).Status);
    }

    [Fact]
    public async Task A_credit_survives_when_the_student_has_switched_instruments()
    {
        var admin = await AdminAsync();
        var seeded = await SeedAsync(admin, "KursDegisti", 0);
        var guitar = await InstrumentAsync(admin, "GUITAR");
        var source = await AddNormalLessonAsync(seeded, Now.AddDays(3));
        (await admin.PostAsJsonAsync($"/api/lessons/{source}/cancel",
            new CancelLesson.Request(CancelLesson.CancelledBy.School, "Tatil"))).EnsureSuccessStatusCode();
        (await admin.DeleteAsync($"/api/students/{seeded.StudentId}/enrollments/{seeded.EnrollmentId}")).EnsureSuccessStatusCode();
        await ReadAsync<Enrollments.EnrollmentResponse>(await admin.PostAsJsonAsync(
            $"/api/students/{seeded.StudentId}/enrollments", new Enrollments.CreateRequest(seeded.TeacherId, guitar, Today, CourseKind.Individual)));
        var credit = Assert.Single(await CreditsAsync(admin, seeded.StudentId));
        Assert.Equal(seeded.InstrumentId, credit.SourceInstrumentId);

        var response = await admin.PostAsJsonAsync($"/api/makeup-credits/{credit.Id}/use", new MakeupCredits.UseRequest(
            seeded.TeacherId, guitar, LessonGenerator.ToUtcInstant(Today.AddDays(8), new TimeOnly(11, 0), Clock.SchoolTimeZone), 45));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }

    [Fact]
    public async Task A_double_tapped_excused_attendance_earns_a_single_credit_and_never_fails_with_a_server_error()
    {
        var admin = await AdminAsync();
        for (var round = 0; round < 5; round++)
        {
            var seeded = await SeedAsync(admin, $"CiftMazeret{round}", 0);
            var lessonId = await AddNormalLessonAsync(seeded, Now.AddHours(-3));
            var responses = await Task.WhenAll(Enumerable.Range(0, 4).Select(_ => admin.PostAsJsonAsync(
                $"/api/lessons/{lessonId}/attendance", new MarkAttendance.MarkRequest(AttendanceStatus.Excused, null))));
            Assert.DoesNotContain(responses, response => (int)response.StatusCode >= 500);
            Assert.Contains(responses, response => response.IsSuccessStatusCode);
            Assert.Single(await CreditsAsync(admin, seeded.StudentId), credit => credit.Status == MakeupCreditStatus.Available);
        }
    }

    [Fact]
    public async Task Two_simultaneous_collections_of_the_same_cycle_take_the_money_once()
    {
        var admin = await AdminAsync();
        for (var round = 0; round < 5; round++)
        {
            var seeded = await SeedAsync(admin, $"CiftTahsil{round}", 1);
            await MarkAsync(admin, seeded.LessonIds[0], AttendanceStatus.Present);
            var responses = await Task.WhenAll(Enumerable.Range(0, 4).Select(_ => CollectAsync(admin, seeded.EnrollmentId, ["D001"], 6000m)));
            Assert.Single(responses, response => response.IsSuccessStatusCode);
            Assert.All(responses.Where(response => !response.IsSuccessStatusCode), response => Assert.Equal(HttpStatusCode.Conflict, response.StatusCode));
            await using var db = await _factory.CreateDbContextAsync();
            var due = Assert.Single(await ReceivablesAsync(seeded.EnrollmentId));
            Assert.Equal(6000m, await db.Payments.Where(p => p.ReceivableId == due.Id).SumAsync(p => p.Amount));
        }
    }

    // --- Veli paneli -------------------------------------------------------------------------

    [Fact]
    public async Task Guardian_cannot_answer_for_a_lesson_that_has_already_started()
    {
        var admin = await AdminAsync();
        var seeded = await SeedAsync(admin, "GecmisYanit", 0);
        var past = await AddNormalLessonAsync(seeded, Now.AddHours(-3));
        var upcoming = await AddNormalLessonAsync(seeded, Now.AddDays(2));
        using var guardian = await GuardianOfAsync(admin, seeded.StudentId);

        var late = await guardian.PostAsJsonAsync($"/api/guardian/me/lessons/{past}/rsvp", new { response = "NotAttending" });
        Assert.Equal(HttpStatusCode.Conflict, late.StatusCode);
        var onTime = await guardian.PostAsJsonAsync($"/api/guardian/me/lessons/{upcoming}/rsvp", new { response = "NotAttending" });
        Assert.Equal(HttpStatusCode.OK, onTime.StatusCode);
    }

    [Fact]
    public async Task Correcting_the_time_of_a_past_lesson_does_not_message_the_guardian()
    {
        var admin = await AdminAsync();
        var seeded = await SeedAsync(admin, "GecmisDuzelt", 0);
        using var guardian = await GuardianOfAsync(admin, seeded.StudentId, consent: true);
        var past = await AddNormalLessonAsync(seeded, Now.AddDays(-2));
        var upcoming = await AddNormalLessonAsync(seeded, Now.AddDays(2));

        var correctedPast = await ReadAsync<UpdateLesson.Response>(await admin.PatchAsJsonAsync($"/api/lessons/{past}",
            new UpdateLesson.Request(seeded.StudentId, seeded.TeacherId, Now.AddDays(-2).AddHours(1), 45, LessonStatus.Normal)));
        var moved = await ReadAsync<UpdateLesson.Response>(await admin.PatchAsJsonAsync($"/api/lessons/{upcoming}",
            new UpdateLesson.Request(seeded.StudentId, seeded.TeacherId, Now.AddDays(3), 45, LessonStatus.Normal)));

        // Dispatcher testlerde saniyede bir çalışır: gelecekteki dersin mesajı gidince geçmişinki de işlenmiştir.
        async Task<NotificationJobStatus> StatusAsync(Guid lessonId)
        {
            await using var db = await _factory.CreateDbContextAsync();
            return await db.NotificationJobs.Where(job => job.ReferenceId == lessonId && job.Type == NotificationJobType.LessonRescheduled)
                .Select(job => job.Status).SingleAsync();
        }
        for (var attempt = 0; attempt < 40 && (await StatusAsync(moved.LessonId) == NotificationJobStatus.Pending
            || await StatusAsync(correctedPast.LessonId) == NotificationJobStatus.Pending); attempt++) await Task.Delay(250);
        Assert.Equal(NotificationJobStatus.Sent, await StatusAsync(moved.LessonId));
        Assert.Equal(NotificationJobStatus.Cancelled, await StatusAsync(correctedPast.LessonId));
    }

    [Fact]
    public async Task Open_debt_reads_the_same_on_the_card_the_portal_and_the_student_analysis()
    {
        var admin = await AdminAsync();
        var seeded = await SeedAsync(admin, "TekBorc", 3);
        foreach (var lessonId in seeded.LessonIds) await MarkAsync(admin, lessonId, AttendanceStatus.Present);
        await PayAsync(admin, seeded.EnrollmentId, "D001", 6000m);
        // Vadesi geçmiş görünen ama 2. dönemi karşılayan, dönemi başlamamış aylık aidat.
        var monthlyId = await AddMonthlyAsync(seeded.EnrollmentId, BillingPeriod.Format(Today.Year, Today.Month), Today.AddDays(-10));
        await using (var db = await _factory.CreateDbContextAsync())
        {
            await BillingDailyJob.MarkOverdueAsync(db, Clock);
            Assert.Equal(ReceivableStatus.Overdue, (await db.Receivables.AsNoTracking().SingleAsync(r => r.Id == monthlyId)).Status);
            // WhatsApp'a "aidat" yazan velinin aldığı yanıtın kaynağı.
            Assert.Empty(await OpenDues.ForEnrollmentsAsync(db, Clock, [seeded.EnrollmentId]));
        }

        Assert.Equal(0m, (await CardAsync(admin, seeded.EnrollmentId)).UnpaidAmount);
        using var guardian = await GuardianOfAsync(admin, seeded.StudentId);
        Assert.All(await GuardianRowsAsync(guardian, seeded.EnrollmentId), row => Assert.Equal(ReceivableStatus.Paid, row.Status));
        var analysis = System.Text.Json.JsonDocument.Parse(await admin.GetStringAsync($"/api/students/{seeded.StudentId}/analysis"));
        Assert.Equal(0m, analysis.RootElement.GetProperty("openBalance").GetDecimal());
    }
}
