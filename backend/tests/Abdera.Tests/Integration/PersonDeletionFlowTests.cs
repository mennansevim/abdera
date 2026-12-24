using System.Net;
using System.Net.Http.Json;
using Abdera.Api.Modules.Auth.Features;
using Abdera.Api.Modules.Billing.Domain;
using Abdera.Api.Modules.Billing.Features;
using Abdera.Api.Modules.Messaging.Domain;
using Abdera.Api.Modules.Messaging.Features;
using Abdera.Api.Modules.Ops.Domain;
using Abdera.Api.Modules.People.Domain;
using Abdera.Api.Modules.People.Features;
using Abdera.Api.Modules.People.Infrastructure;
using Abdera.Api.Modules.Scheduling.Features;
using Abdera.Api.Modules.Show.Domain;
using Abdera.Api.Modules.Show.Features;
using Abdera.Api.Modules.Progress.Domain;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Abdera.Tests.Integration;

// Kalıcı silme (kullanıcı isteği: "tamamen silme opsiyonu olmalı").
//
// Bu dosyanın en önemli testi YETİM SATIR testidir: bir öğrenci silindikten sonra ona,
// kayıtlarına, derslerine veya aidatlarına referans veren HİÇBİR satır kalmamalı. Kişiye
// referans veren tabloların çoğunda veritabanı FK'sı yok (modüller arası bağlar açık id
// sorgularıyla kuruluyor), dolayısıyla eksiksizliği veritabanı değil bu test garanti eder -
// yeni bir tablo eklendiğinde burası kırılır ve PersonEraser güncellenir.
public class PersonDeletionFlowTests : IClassFixture<AbderaWebApplicationFactory>
{
    private readonly AbderaWebApplicationFactory _factory;

    public PersonDeletionFlowTests(AbderaWebApplicationFactory factory)
    {
        _factory = factory;
    }

    private async Task<HttpClient> CreateAdminClientAsync()
    {
        var client = _factory.CreateClient();
        var response = await client.PostAsJsonAsync("/api/auth/login", new Login.Request("admin@test.local", "Test1234!"));
        response.EnsureSuccessStatusCode();
        return client;
    }

    private static async Task<T> ReadAsync<T>(HttpResponseMessage response)
    {
        var body = await response.Content.ReadAsStringAsync();
        Assert.True(
            response.StatusCode is HttpStatusCode.OK or HttpStatusCode.Created,
            $"Beklenmeyen durum: {(int)response.StatusCode} {response.StatusCode}, gövde: {body}");
        return System.Text.Json.JsonSerializer.Deserialize<T>(body, TestJson.Options)!;
    }

    private static Task<HttpResponseMessage> PostPaymentAsync(
        HttpClient client, Guid receivableId, Payments.CreateRequest request)
    {
        var message = new HttpRequestMessage(HttpMethod.Post, $"/api/receivables/{receivableId}/payments")
        {
            Content = JsonContent.Create(request),
        };
        message.Headers.Add("Idempotency-Key", Guid.NewGuid().ToString("N"));
        return client.SendAsync(message);
    }

    private record Seeded(Guid StudentId, Guid TeacherId, Guid EnrollmentId, Guid GuardianId, Guid ReceivableId, Guid ShowId);

    // Bir öğrenciyi mümkün olduğunca "dolu" kurar: veli, ders serisi ve üretilmiş dersler,
    // yoklama, aidat, ödeme, telafi kredisi, fotoğraf ve gösteri programındaki sırası.
    private async Task<Seeded> SeedLoadedStudentAsync(HttpClient admin, string suffix)
    {
        var instruments = await ReadAsync<List<Instruments.InstrumentResponse>>(await admin.GetAsync("/api/instruments"));
        var piano = instruments.Single(instrument => instrument.Code == "PIANO");

        var teacher = (await ReadAsync<Teachers.CreateResponse>(await admin.PostAsJsonAsync(
            "/api/teachers", new Teachers.CreateRequest($"Sil{suffix}", "Ogretmen", [piano.Id], $"sil.{suffix}@test.local")))).Teacher;

        var student = await ReadAsync<Students.StudentResponse>(await admin.PostAsJsonAsync(
            "/api/students", new Students.CreateRequest($"Sil{suffix}", "Ogrenci", new DateOnly(2014, 1, 1))));

        var phoneDigits = TestPhones.NextDigits();
        var guardian = await ReadAsync<Guardians.GuardianResponse>(await admin.PostAsJsonAsync(
            "/api/guardians", new Guardians.CreateRequest($"Veli{suffix}", "Soyad", $"0533{phoneDigits}")));
        (await admin.PostAsJsonAsync($"/api/students/{student.Id}/guardians",
            new LinkGuardianToStudent.Request(guardian.Id, "anne", true))).EnsureSuccessStatusCode();

        var enrollment = await ReadAsync<Enrollments.EnrollmentResponse>(await admin.PostAsJsonAsync(
            $"/api/students/{student.Id}/enrollments",
            new Enrollments.CreateRequest(teacher.Id, piano.Id, new DateOnly(2026, 9, 1), CourseKind.Individual)));

        (await admin.PostAsJsonAsync("/api/lesson-series", new LessonSeriesFeatures.CreateRequest(
            enrollment.Id, DayOfWeek.Tuesday, new TimeOnly(18, 0), 45, new DateOnly(2026, 9, 1), null)))
            .EnsureSuccessStatusCode();

        // Kayıt açılışı bu ayın aidatını zaten açtı (EnrollmentReceivableOpener); silme akışı
        // tam olarak bu otomatik satırı (ve üstündeki ödemeyi) temizleyebilmeli.
        var period = TestPeriods.Current(_factory.Services);
        var billing = await ReadAsync<List<StudentBilling.StudentBillingResponse>>(
            await admin.GetAsync($"/api/students/{student.Id}/billing"));
        var receivable = billing.Single(row => row.EnrollmentId == enrollment.Id).Receivables.Single(r => r.Period == period);
        (await PostPaymentAsync(admin, receivable.Id,
            new Payments.CreateRequest(1000m, new DateOnly(2026, 9, 3), PaymentMethod.Cash, null, null)))
            .EnsureSuccessStatusCode();

        var show = await ReadAsync<Shows.ShowDetailResponse>(await admin.PostAsJsonAsync(
            "/api/shows", new Shows.CreateRequest($"Silme {suffix}", null, new DateTimeOffset(2027, 6, 1, 16, 0, 0, TimeSpan.Zero))));
        (await admin.PostAsJsonAsync($"/api/shows/{show.Id}/items", new Shows.ItemRequest(
            ShowItemKind.Performance, "1. Bölüm", student.Id, piano.Id, teacher.Id, "Eser", "Besteci", 4, null)))
            .EnsureSuccessStatusCode();

        return new Seeded(student.Id, teacher.Id, enrollment.Id, guardian.Id, receivable.Id, show.Id);
    }

    [Fact]
    public async Task Impact_report_counts_everything_that_will_be_removed()
    {
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLoadedStudentAsync(admin, "etki");

        var impact = await ReadAsync<PersonEraser.StudentImpact>(
            await admin.GetAsync($"/api/students/{seeded.StudentId}/deletion-impact"));

        Assert.Equal(1, impact.Enrollments);
        Assert.True(impact.Lessons > 0, "Ders serisinden ders üretilmiş olmalı.");
        Assert.Equal(1, impact.Receivables);
        Assert.Equal(1, impact.Payments);
        Assert.Equal(1000m, impact.CollectedAmount);
        Assert.Equal(1, impact.ShowItems);
        // Velinin başka çocuğu yok - öğrenciyle birlikte silineceği bildirilmeli.
        Assert.Equal(1, impact.GuardiansToDelete);
    }

    [Fact]
    public async Task Deleting_a_student_with_payments_needs_an_explicit_confirmation()
    {
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLoadedStudentAsync(admin, "onay");

        var blocked = await admin.DeleteAsync($"/api/students/{seeded.StudentId}");
        Assert.Equal(HttpStatusCode.Conflict, blocked.StatusCode);
        Assert.Contains("ödeme", await blocked.Content.ReadAsStringAsync(), StringComparison.OrdinalIgnoreCase);

        await using var db = await _factory.CreateDbContextAsync();
        Assert.True(await db.Students.AnyAsync(student => student.Id == seeded.StudentId));
    }

    [Fact]
    public async Task Deleting_a_student_leaves_no_orphan_row_anywhere()
    {
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLoadedStudentAsync(admin, "yetim");

        await using var db = await _factory.CreateDbContextAsync();
        var enrollmentIds = await db.Enrollments.Where(e => e.StudentId == seeded.StudentId).Select(e => e.Id).ToListAsync();
        var seriesIds = await db.LessonSeries.Where(s => enrollmentIds.Contains(s.EnrollmentId)).Select(s => s.Id).ToListAsync();
        var lessonIds = await db.Lessons.Where(l => l.StudentId == seeded.StudentId).Select(l => l.Id).ToListAsync();
        var receivableIds = await db.Receivables.Where(r => enrollmentIds.Contains(r.EnrollmentId)).Select(r => r.Id).ToListAsync();
        var paymentIds = await db.Payments.Where(p => receivableIds.Contains(p.ReceivableId)).Select(p => p.Id).ToListAsync();
        Assert.NotEmpty(lessonIds);
        Assert.NotEmpty(paymentIds);
        // Test ortamında AI kapalı; önbellek satırı elle kurulur ki silme kapsamı sınansın.
        db.ProgressSummaries.Add(ProgressSummary.Create(
            seeded.StudentId, null, ProgressPeriod.StartFor(DateOnly.FromDateTime(DateTime.UtcNow)), "Genel gelişim yorumu.", 1, DateTimeOffset.UtcNow, "test-model", DateTimeOffset.UtcNow));
        // Dönem karnesi öğrenciye ve kurs kaydına bağlıdır (issue #15).
        var karne = TermReport.Create(seeded.StudentId, seeded.EnrollmentId, seeded.TeacherId,
            ReportTerm.Containing(DateOnly.FromDateTime(DateTime.UtcNow)), DateTimeOffset.UtcNow);
        karne.SaveComment("Karne yorumu.", DateTimeOffset.UtcNow);
        db.TermReports.Add(karne);
        // Yoklama kartına elle yazılmış geçmiş ders kurs kaydına bağlıdır (AD10).
        db.ManualAttendanceEntries.Add(Abdera.Api.Modules.Attendance.Domain.ManualAttendanceEntry.Create(
            seeded.EnrollmentId, DateOnly.FromDateTime(DateTime.UtcNow).AddDays(-3), null, DateTimeOffset.UtcNow));
        // Ses Defteri: satır PersonEraser'la, diskteki dosya commit'ten sonra gider (issue #52).
        var audioStore = _factory.Services.GetRequiredService<Abdera.Api.Modules.Progress.Infrastructure.AudioClipStore>();
        var audioClip = Abdera.Api.Modules.Progress.Domain.AudioClip.Create(
            seeded.StudentId, seeded.TeacherId, lessonIds[0], "Minuet", Abdera.Api.Modules.Progress.Domain.AudioFormat.WebM,
            4_000, 10, Guid.NewGuid(), DateTimeOffset.UtcNow);
        db.AudioClips.Add(audioClip);
        await audioStore.SaveAsync(audioClip.FileName, new byte[4_000]);
        // Program değişikliği mesajı ve bildirimi seriyi işaret eder (LessonScheduleChanged).
        // Gönderilmiş, veli dışı bir numaraya giden satır: yalnızca seri koşulu bunu silebilir.
        Assert.NotEmpty(seriesIds);
        db.NotificationJobs.Add(NotificationJob.Create(
            NotificationJobType.LessonScheduleChanged, "+905009998877", "lesson_series", seriesIds[0], DateTimeOffset.UtcNow, DateTimeOffset.UtcNow));
        db.StaffNotifications.Add(StaffNotification.Create(
            await db.Users.Select(u => u.Id).FirstAsync(), StaffNotificationType.LessonMoved, "Ders programı değişti", "test",
            "lesson_series", seriesIds[0], DateTimeOffset.UtcNow));
        // Personel WhatsApp job'ı derse değil ekran içi satıra bağlıdır (docs/10-decisions.md AN):
        // satırla birlikte gitmezse yetim kalır.
        var staffQuestion = StaffNotification.Create(
            await db.Users.Select(u => u.Id).FirstAsync(), StaffNotificationType.AttendanceMissing, "Öğrenci derse geldi mi?", "test",
            "lesson", lessonIds[0], DateTimeOffset.UtcNow);
        db.StaffNotifications.Add(staffQuestion);
        db.NotificationJobs.Add(NotificationJob.Create(
            NotificationJobType.StaffAttendanceCheck, "+905009998866", StaffNotificationJobs.ReferenceType, staffQuestion.Id,
            DateTimeOffset.UtcNow, DateTimeOffset.UtcNow));
        // Karşılama mesajı satırı veliyi işaret eder (BK); gönderilmiş ve eski numaraya ait olsa da gitmeli.
        var welcomeJob = NotificationJob.Create(
            NotificationJobType.GuardianWelcome, "+905009998855", GuardianWelcomeSender.ReferenceType, seeded.GuardianId,
            DateTimeOffset.UtcNow, DateTimeOffset.UtcNow);
        welcomeJob.RecordDirectSend("+905009998855", error: null, DateTimeOffset.UtcNow);
        db.NotificationJobs.Add(welcomeJob);
        var correctedPayment = await db.Payments.FirstAsync(p => paymentIds.Contains(p.Id));
        db.PaymentDateCorrections.Add(PaymentDateCorrection.Create(
            correctedPayment.Id, correctedPayment.PaymentDate, correctedPayment.PaymentDate.AddDays(-1), "Geç işlendi",
            DateOnly.MaxValue, await db.Users.Select(u => u.Id).FirstAsync(), DateTimeOffset.UtcNow));
        // Velinin portaldan açtığı iptal talebi ve yöneticinin zilindeki satırı (BI).
        var futureLesson = await db.Lessons.FirstAsync(l => lessonIds.Contains(l.Id) && l.StartAt > DateTimeOffset.UtcNow);
        var guardianRequest = Abdera.Api.Modules.Scheduling.Domain.GuardianLessonRequest.ForCancel(
            seeded.GuardianId, futureLesson, "Tatildeyiz", DateTimeOffset.UtcNow);
        db.GuardianLessonRequests.Add(guardianRequest);
        var guardianRequestNotice = StaffNotification.Create(
            await db.Users.Select(u => u.Id).FirstAsync(), StaffNotificationType.GuardianLessonRequest, "Veli ders iptali istiyor", "test",
            GuardianLessonRequests.ReferenceType, guardianRequest.Id, DateTimeOffset.UtcNow);
        db.StaffNotifications.Add(guardianRequestNotice);
        await db.SaveChangesAsync();

        var deleted = await admin.DeleteAsync($"/api/students/{seeded.StudentId}?force=true");
        Assert.Equal(HttpStatusCode.OK, deleted.StatusCode);

        db.ChangeTracker.Clear();
        Assert.False(await db.Students.AnyAsync(s => s.Id == seeded.StudentId));
        Assert.False(await db.GuardianLessonRequests.AnyAsync(r => r.StudentId == seeded.StudentId));
        Assert.False(await db.StaffNotifications.AnyAsync(n => n.Id == guardianRequestNotice.Id));
        Assert.False(await db.Enrollments.AnyAsync(e => enrollmentIds.Contains(e.Id)));
        Assert.False(await db.LessonSeries.AnyAsync(s => seriesIds.Contains(s.Id)));
        Assert.False(await db.Lessons.AnyAsync(l => lessonIds.Contains(l.Id)));
        Assert.False(await db.LessonAttendances.AnyAsync(a => lessonIds.Contains(a.LessonId)));
        Assert.False(await db.ManualAttendanceEntries.AnyAsync(e => enrollmentIds.Contains(e.EnrollmentId)));
        Assert.False(await db.LessonRsvps.AnyAsync(r => lessonIds.Contains(r.LessonId)));
        Assert.False(await db.LessonNotes.AnyAsync(n => lessonIds.Contains(n.LessonId)));
        Assert.False(await db.LessonChangeRequests.AnyAsync(c => lessonIds.Contains(c.LessonId)));
        Assert.False(await db.PracticeAssignments.AnyAsync(p => lessonIds.Contains(p.LessonId)));
        Assert.False(await db.SkillAssessments.AnyAsync(a => a.StudentId == seeded.StudentId));
        Assert.False(await db.PracticeJournalEntries.AnyAsync(p => p.StudentId == seeded.StudentId));
        Assert.False(await db.AudioClips.AnyAsync(c => c.StudentId == seeded.StudentId));
        Assert.Null(audioStore.ExistingPath(audioClip.FileName));
        Assert.False(await db.ProgressSummaries.AnyAsync(s => s.StudentId == seeded.StudentId));
        Assert.False(await db.TermReports.AnyAsync(r => r.StudentId == seeded.StudentId));
        Assert.False(await db.Receivables.AnyAsync(r => receivableIds.Contains(r.Id)));
        Assert.False(await db.Payments.AnyAsync(p => paymentIds.Contains(p.Id)));
        Assert.False(await db.PaymentCorrections.AnyAsync(c => paymentIds.Contains(c.PaymentId)));
        Assert.False(await db.PaymentDateCorrections.AnyAsync(c => paymentIds.Contains(c.PaymentId)));
        Assert.False(await db.MakeupCredits.AnyAsync(c => c.StudentId == seeded.StudentId));
        Assert.False(await db.StudentGuardians.AnyAsync(sg => sg.StudentId == seeded.StudentId));
        Assert.False(await db.StudentPhotos.AnyAsync(p => p.StudentId == seeded.StudentId));
        Assert.False(await db.ShowItems.AnyAsync(i => i.StudentId == seeded.StudentId));
        Assert.False(await db.NotificationJobs.AnyAsync(j => lessonIds.Contains(j.ReferenceId) || receivableIds.Contains(j.ReferenceId) || seriesIds.Contains(j.ReferenceId)));
        Assert.False(await db.StaffNotifications.AnyAsync(n => n.Id == staffQuestion.Id));
        Assert.False(await db.NotificationJobs.AnyAsync(j => j.ReferenceId == staffQuestion.Id));
        Assert.False(await db.NotificationJobs.AnyAsync(j => j.ReferenceId == seeded.GuardianId));
        Assert.False(await db.StaffNotifications.AnyAsync(n => lessonIds.Contains(n.ReferenceId) || receivableIds.Contains(n.ReferenceId) || seriesIds.Contains(n.ReferenceId)));

        // Başka öğrencisi olmayan veli de gider - kalırsa aynı numarayla yeniden kayıt
        // "Bu telefon numarasıyla kayıtlı bir veli zaten var" hatasına takılıyordu.
        Assert.False(await db.Guardians.AnyAsync(g => g.Id == seeded.GuardianId));
        Assert.False(await db.GuardianLoginCodes.AnyAsync(c => c.GuardianId == seeded.GuardianId));
        Assert.False(await db.WhatsAppMessages.AnyAsync(m => m.GuardianId == seeded.GuardianId));
        Assert.False(await db.VirtualIbans.AnyAsync(v => v.GuardianId == seeded.GuardianId));

        // Silme işleminin kendisi audit'te durur.
        Assert.True(await db.AuditLogs.AnyAsync(log => log.Action == "student.deleted" && log.EntityId == seeded.StudentId));
    }

    [Fact]
    public async Task Deleting_a_student_keeps_a_guardian_who_still_has_a_sibling_enrolled()
    {
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLoadedStudentAsync(admin, "kardes");

        var sibling = await ReadAsync<Students.StudentResponse>(await admin.PostAsJsonAsync(
            "/api/students", new Students.CreateRequest("Kardes", "Ogrenci", new DateOnly(2016, 1, 1))));
        (await admin.PostAsJsonAsync($"/api/students/{sibling.Id}/guardians",
            new LinkGuardianToStudent.Request(seeded.GuardianId, "anne", true))).EnsureSuccessStatusCode();

        var impact = await ReadAsync<PersonEraser.StudentImpact>(
            await admin.GetAsync($"/api/students/{seeded.StudentId}/deletion-impact"));
        Assert.Equal(0, impact.GuardiansToDelete);

        var deleted = await admin.DeleteAsync($"/api/students/{seeded.StudentId}?force=true");
        Assert.Equal(HttpStatusCode.OK, deleted.StatusCode);

        await using var db = await _factory.CreateDbContextAsync();
        Assert.True(await db.Guardians.AnyAsync(g => g.Id == seeded.GuardianId));
        Assert.True(await db.StudentGuardians.AnyAsync(sg => sg.GuardianId == seeded.GuardianId && sg.StudentId == sibling.Id));
    }

    [Fact]
    public async Task A_deleted_students_guardian_phone_can_be_registered_again()
    {
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLoadedStudentAsync(admin, "tekrar");

        await using var db = await _factory.CreateDbContextAsync();
        var phone = (await db.Guardians.AsNoTracking().SingleAsync(g => g.Id == seeded.GuardianId)).PhoneNumber;

        (await admin.DeleteAsync($"/api/students/{seeded.StudentId}?force=true")).EnsureSuccessStatusCode();

        var again = await admin.PostAsJsonAsync("/api/guardians", new Guardians.CreateRequest("Yeni", "Veli", phone));
        Assert.Equal(HttpStatusCode.Created, again.StatusCode);
    }

    [Fact]
    public async Task Deleting_a_teacher_with_reassignment_keeps_every_student_record()
    {
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLoadedStudentAsync(admin, "devir");

        var instruments = await ReadAsync<List<Instruments.InstrumentResponse>>(await admin.GetAsync("/api/instruments"));
        var piano = instruments.Single(instrument => instrument.Code == "PIANO");
        var successor = (await ReadAsync<Teachers.CreateResponse>(await admin.PostAsJsonAsync(
            "/api/teachers", new Teachers.CreateRequest("Devralan", "Ogretmen", [piano.Id], "devralan@test.local")))).Teacher;

        // Grup dersi sınıfı da yeni öğretmene geçer.
        var group = await ReadAsync<LessonGroups.LessonGroupResponse>(await admin.PostAsJsonAsync("/api/lesson-groups",
            new LessonGroups.CreateRequest("Devir grubu", seeded.TeacherId, piano.Id, DayOfWeek.Sunday, new TimeOnly(9, 0), new DateOnly(2026, 9, 6))));

        await using var db = await _factory.CreateDbContextAsync();
        var lessonCountBefore = await db.Lessons.CountAsync(l => l.TeacherId == seeded.TeacherId);
        Assert.True(lessonCountBefore > 0);

        var response = await admin.DeleteAsync($"/api/teachers/{seeded.TeacherId}?reassignTo={successor.Id}");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        db.ChangeTracker.Clear();
        Assert.False(await db.Teachers.AnyAsync(t => t.Id == seeded.TeacherId));
        // Öğrenci, kaydı, dersleri ve ödemesi olduğu gibi duruyor - yalnızca öğretmeni değişti.
        Assert.True(await db.Students.AnyAsync(s => s.Id == seeded.StudentId));
        Assert.True(await db.Receivables.AnyAsync(r => r.Id == seeded.ReceivableId));
        Assert.True(await db.Payments.AnyAsync(p => p.ReceivableId == seeded.ReceivableId));
        Assert.Equal(successor.Id, (await db.Enrollments.SingleAsync(e => e.Id == seeded.EnrollmentId)).TeacherId);
        Assert.Equal(lessonCountBefore, await db.Lessons.CountAsync(l => l.TeacherId == successor.Id));
        Assert.False(await db.Lessons.AnyAsync(l => l.TeacherId == seeded.TeacherId));
        Assert.Equal(successor.Id, (await db.LessonGroups.SingleAsync(g => g.Id == group.Id)).TeacherId);
    }

    [Fact]
    public async Task Deleting_a_teacher_without_reassignment_warns_then_removes_the_login_account()
    {
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLoadedStudentAsync(admin, "tumden");
        var piano = (await ReadAsync<List<Instruments.InstrumentResponse>>(await admin.GetAsync("/api/instruments")))
            .Single(instrument => instrument.Code == "PIANO");
        await ReadAsync<LessonGroups.LessonGroupResponse>(await admin.PostAsJsonAsync("/api/lesson-groups",
            new LessonGroups.CreateRequest("Silinecek grup", seeded.TeacherId, piano.Id, DayOfWeek.Sunday, new TimeOnly(9, 0), new DateOnly(2026, 9, 6))));

        await using var db = await _factory.CreateDbContextAsync();
        var userId = (await db.Teachers.AsNoTracking().SingleAsync(t => t.Id == seeded.TeacherId)).UserId;
        Assert.NotNull(userId);
        // Öğretmen kapsamlı AI yorum önbelleği FK ile öğretmene bağlı; silmeyi engellememeli.
        db.ProgressSummaries.Add(ProgressSummary.Create(
            seeded.StudentId, seeded.TeacherId, ProgressPeriod.StartFor(DateOnly.FromDateTime(DateTime.UtcNow)), "Genel gelişim yorumu.", 1, DateTimeOffset.UtcNow, "test-model", DateTimeOffset.UtcNow));
        // Haftalık ders ödemesi (O1): ücret ve ödeme satırı öğretmene bağlı, silinmeli; gider
        // defterindeki karşılığı okulun kaydıdır ve kalmalı.
        var now = DateTimeOffset.UtcNow;
        var payWeek = TeacherPayWeek.Containing(new DateOnly(2026, 9, 1));
        var payoutExpense = Expense.Create(ExpenseCategory.Salary, "Haftalık ders ödemesi", 900m, "TRY", payWeek.End, null, null, now);
        db.Expenses.Add(payoutExpense);
        db.TeacherPayRates.Add(TeacherPayRate.Create(seeded.TeacherId, 300m, "TRY", null, now));
        db.TeacherWeeklyPayouts.Add(TeacherWeeklyPayout.Create(
            seeded.TeacherId, payWeek, 3, 300m, 900m, 900m, "TRY", payWeek.End, null, payoutExpense.Id, null, now));
        // Aylık grup dersi payı (AC) da öğretmene bağlıdır ve silinir; gider satırı kalır.
        var groupExpense = Expense.Create(ExpenseCategory.Salary, "Aylık grup dersi payı", 1800m, "TRY", payWeek.End, null, null, now);
        db.Expenses.Add(groupExpense);
        db.TeacherMonthlyGroupPayouts.Add(TeacherMonthlyGroupPayout.Create(
            seeded.TeacherId, "2026-09", 4500m, 1, 40m, 1800m, 1800m, "TRY", payWeek.End, null, groupExpense.Id, null, now));
        // Hata bildirimi okulun kaydıdır: kalır, yalnızca gönderen bağı kopar.
        var bugReport = BugReport.Create(userId!.Value, BugReportKind.Bug, "/dashboard", "Silinen öğretmenin bildirimi.", null, null, now);
        db.BugReports.Add(bugReport);
        await db.SaveChangesAsync();

        var impact = await ReadAsync<PersonEraser.TeacherImpact>(
            await admin.GetAsync($"/api/teachers/{seeded.TeacherId}/deletion-impact"));
        Assert.Equal(2, impact.WeeklyPayouts);
        Assert.Equal(2700m, impact.PaidToTeacher);

        var blocked = await admin.DeleteAsync($"/api/teachers/{seeded.TeacherId}");
        Assert.Equal(HttpStatusCode.Conflict, blocked.StatusCode);
        Assert.Contains("devred", await blocked.Content.ReadAsStringAsync(), StringComparison.OrdinalIgnoreCase);

        var forced = await admin.DeleteAsync($"/api/teachers/{seeded.TeacherId}?force=true");
        Assert.Equal(HttpStatusCode.OK, forced.StatusCode);

        db.ChangeTracker.Clear();
        Assert.False(await db.Teachers.AnyAsync(t => t.Id == seeded.TeacherId));
        Assert.False(await db.Users.AnyAsync(u => u.Id == userId));
        Assert.False(await db.TeacherInstruments.AnyAsync(ti => ti.TeacherId == seeded.TeacherId));
        Assert.False(await db.Enrollments.AnyAsync(e => e.TeacherId == seeded.TeacherId));
        Assert.False(await db.Receivables.AnyAsync(r => r.Id == seeded.ReceivableId));
        Assert.False(await db.ProgressSummaries.AnyAsync(s => s.TeacherId == seeded.TeacherId));
        Assert.False(await db.TeacherPayRates.AnyAsync(r => r.TeacherId == seeded.TeacherId));
        Assert.False(await db.TeacherWeeklyPayouts.AnyAsync(p => p.TeacherId == seeded.TeacherId));
        Assert.False(await db.LessonGroups.AnyAsync(g => g.TeacherId == seeded.TeacherId));
        Assert.False(await db.TeacherMonthlyGroupPayouts.AnyAsync(p => p.TeacherId == seeded.TeacherId));
        Assert.True(await db.Expenses.AnyAsync(e => e.Id == groupExpense.Id));
        Assert.True(await db.Expenses.AnyAsync(e => e.Id == payoutExpense.Id));
        Assert.Null((await db.BugReports.AsNoTracking().SingleAsync(r => r.Id == bugReport.Id)).CreatedByUserId);
        // Öğrencinin kendisi durur - silinen öğretmendi.
        Assert.True(await db.Students.AnyAsync(s => s.Id == seeded.StudentId));
    }

    [Fact]
    public async Task Reassignment_target_must_be_another_active_teacher()
    {
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLoadedStudentAsync(admin, "hedef");

        var toSelf = await admin.DeleteAsync($"/api/teachers/{seeded.TeacherId}?reassignTo={seeded.TeacherId}");
        Assert.Equal(HttpStatusCode.BadRequest, toSelf.StatusCode);

        var toMissing = await admin.DeleteAsync($"/api/teachers/{seeded.TeacherId}?reassignTo={Guid.NewGuid()}");
        Assert.Equal(HttpStatusCode.NotFound, toMissing.StatusCode);
    }
}
