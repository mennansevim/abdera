using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using Abdera.Api.Modules.Attendance.Domain;
using Abdera.Api.Modules.Billing.Domain;
using Abdera.Api.Modules.Billing.Features;
using Abdera.Api.Modules.Auth.Features;
using Abdera.Api.Modules.Messaging.Domain;
using Abdera.Api.Modules.Messaging.Features;
using Abdera.Api.Modules.Messaging.Infrastructure;
using Abdera.Api.Modules.People.Features;
using Abdera.Api.Modules.People.Infrastructure;
using Abdera.Api.Modules.Scheduling.Features;
using Abdera.Api.Shared;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace Abdera.Tests.Integration;

// docs/06-whatsapp.md sequence diyagramlari + docs/10-decisions.md A4/A5/A7/A8. Bu dosya
// gerçek Postgres gerektiren tarafı kapsar: UNIQUE(type,reference_type,reference_id)
// idempotency, FOR UPDATE SKIP LOCKED üzerinden gerçek dispatch, webhook idempotency/imza.
// Sessiz saat (A6) hesaplaması saf birim testinde (MessagingDomainTests) kapsanıyor -
// IClock burada gerçek SystemClock olduğu için "şu an sessiz saat içinde mi" deterministik
// biçimde kurulamıyor; bu bilinçli bir sınır, docs/11-progress-log.md'de not düşüldü.
public class MessagingFlowTests : IClassFixture<AbderaWebApplicationFactory>
{
    private readonly AbderaWebApplicationFactory _factory;

    public MessagingFlowTests(AbderaWebApplicationFactory factory)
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

    // TeacherId ve yedek enstrümanlar, aynı öğrenciye İKİNCİ bir ders programı açması gereken
    // testler için: "aynı enstrüman başka kayıttan alınamaz" kuralı (LessonSeriesFeatures
    // .EnsureSingleSeriesPerInstrumentAsync); aynı kayda ikinci gün eklenebilir ama bu testler
    // iki ayrı kurs istiyor, bu yüzden ikinci program farklı bir enstrümandan açılır.
    internal record SeededLesson(
        Guid LessonId, Guid StudentId, Guid GuardianId, string GuardianPhone, Guid EnrollmentId,
        Guid TeacherId, Guid[] SpareInstrumentIds);

    // teacherEmail verilirse öğretmenin giriş hesabı da açılır (ekran içi bildirim alabilmesi için).
    internal static async Task<SeededLesson> SeedLessonAsync(HttpClient admin, string suffix, string? teacherEmail = null)
    {
        var instruments = await (await admin.GetAsync("/api/instruments"))
            .Content.ReadFromJsonAsync<List<Instruments.InstrumentResponse>>(TestJson.Options);
        var piano = instruments!.Single(i => i.Code == "PIANO");
        var spares = instruments!.Where(i => i.Code is "GUITAR" or "VIOLIN").Select(i => i.Id).ToArray();

        var teacher = (await (await admin.PostAsJsonAsync("/api/teachers",
                new Teachers.CreateRequest($"Öğretmen{suffix}", "Soyad", [piano.Id, .. spares], teacherEmail)))
            .Content.ReadFromJsonAsync<Teachers.CreateResponse>(TestJson.Options))!.Teacher;

        var student = (await (await admin.PostAsJsonAsync("/api/students",
                new Students.CreateRequest($"Öğrenci{suffix}", "Soyad", new DateOnly(2014, 1, 1))))
            .Content.ReadFromJsonAsync<Students.StudentResponse>(TestJson.Options))!;

        var phoneDigits = TestPhones.NextDigits();
        var guardianPhone = $"0555{phoneDigits}";
        var guardian = (await (await admin.PostAsJsonAsync("/api/guardians",
                new Guardians.CreateRequest($"Veli{suffix}", "Soyad", guardianPhone)))
            .Content.ReadFromJsonAsync<Guardians.GuardianResponse>(TestJson.Options))!;

        await admin.PostAsJsonAsync($"/api/students/{student.Id}/guardians",
            new LinkGuardianToStudent.Request(guardian.Id, "anne", true));

        var enrollment = (await (await admin.PostAsJsonAsync($"/api/students/{student.Id}/enrollments",
                new Enrollments.CreateRequest(teacher.Id, piano.Id, new DateOnly(2026, 8, 1))))
            .Content.ReadFromJsonAsync<Enrollments.EnrollmentResponse>(TestJson.Options))!;

        var dayOfWeek = suffix.GetHashCode() % 2 == 0 ? DayOfWeek.Monday : DayOfWeek.Wednesday;
        var seriesResponse = await admin.PostAsJsonAsync("/api/lesson-series", new LessonSeriesFeatures.CreateRequest(
            enrollment.Id, dayOfWeek, new TimeOnly(17, 0), 45, DateOnly.FromDateTime(DateTime.UtcNow), null));
        var created = (await seriesResponse.Content.ReadFromJsonAsync<LessonSeriesFeatures.CreateResponse>(TestJson.Options))!;
        Assert.True(created.Generation.Created > 0);

        var lessonsResponse = await admin.GetAsync(
            $"/api/calendar?from={Uri.EscapeDataString(DateTimeOffset.UtcNow.ToString("O"))}&to={Uri.EscapeDataString(DateTimeOffset.UtcNow.AddDays(90).ToString("O"))}&teacherId={teacher.Id}");
        var lessons = await lessonsResponse.Content.ReadFromJsonAsync<List<Calendar.LessonResponse>>(TestJson.Options);
        var lesson = lessons!.OrderBy(l => l.StartAt).First();

        return new SeededLesson(
            lesson.Id, student.Id, guardian.Id, guardianPhone, enrollment.Id, teacher.Id, spares);
    }

    // Aynı öğrenciye farklı bir enstrümandan ikinci bir kurs kaydı - ikinci ders programı
    // ancak böyle açılabilir (bkz. SeededLesson yorumu).
    private static async Task<Guid> AddSpareEnrollmentAsync(HttpClient admin, SeededLesson seeded, int spareIndex)
    {
        var response = await admin.PostAsJsonAsync($"/api/students/{seeded.StudentId}/enrollments",
            new Enrollments.CreateRequest(seeded.TeacherId, seeded.SpareInstrumentIds[spareIndex], new DateOnly(2026, 8, 1)));
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<Enrollments.EnrollmentResponse>(TestJson.Options))!.Id;
    }

    [Fact]
    public async Task Creating_lesson_series_schedules_one_lesson_reminder_per_generated_lesson()
    {
        await using var db = await _factory.CreateDbContextAsync();
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLessonAsync(admin, "sched1");

        var generatedLessonIds = await db.Lessons.Where(l => l.StudentId == seeded.StudentId).Select(l => l.Id).ToListAsync();
        var jobs = await db.NotificationJobs
            .Where(j => j.Type == NotificationJobType.LessonReminder && generatedLessonIds.Contains(j.ReferenceId))
            .ToListAsync();

        Assert.Equal(generatedLessonIds.Count, jobs.Count);
        Assert.All(jobs, j => Assert.Equal(NotificationJobStatus.Pending, j.Status));
        Assert.All(jobs, j => Assert.Equal("+90" + seeded.GuardianPhone[1..], j.RecipientPhoneNumber));
    }

    [Fact]
    public async Task Regenerating_lesson_series_does_not_duplicate_reminder_jobs()
    {
        await using var db = await _factory.CreateDbContextAsync();
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLessonAsync(admin, "sched2");

        var seriesId = await db.Lessons.Where(l => l.Id == seeded.LessonId).Select(l => l.LessonSeriesId).SingleAsync();
        var beforeCount = await db.NotificationJobs.CountAsync(j => j.Type == NotificationJobType.LessonReminder);

        // docs/10-decisions.md A5: aynı referans için ikinci kez job açılmaz (UNIQUE kısıt +
        // NotificationScheduler'ın kendi AnyAsync kontrolü).
        var regenerateResponse = await admin.PostAsJsonAsync($"/api/lesson-series/{seriesId}/generate", new { });
        Assert.Equal(HttpStatusCode.OK, regenerateResponse.StatusCode);

        var afterCount = await db.NotificationJobs.CountAsync(j => j.Type == NotificationJobType.LessonReminder);
        Assert.Equal(beforeCount, afterCount);
    }

    [Fact]
    public async Task Guardian_without_notification_consent_never_gets_a_job()
    {
        await using var db = await _factory.CreateDbContextAsync();
        var admin = await CreateAdminClientAsync();

        var instruments = await (await admin.GetAsync("/api/instruments"))
            .Content.ReadFromJsonAsync<List<Instruments.InstrumentResponse>>(TestJson.Options);
        var guitar = instruments!.Single(i => i.Code == "GUITAR");

        var teacher = (await (await admin.PostAsJsonAsync("/api/teachers",
                new Teachers.CreateRequest("ConsentTeacher", "Soyad", [guitar.Id], null)))
            .Content.ReadFromJsonAsync<Teachers.CreateResponse>(TestJson.Options))!.Teacher;
        var student = (await (await admin.PostAsJsonAsync("/api/students",
                new Students.CreateRequest("ConsentStudent", "Soyad", new DateOnly(2014, 1, 1))))
            .Content.ReadFromJsonAsync<Students.StudentResponse>(TestJson.Options))!;
        var guardian = (await (await admin.PostAsJsonAsync("/api/guardians",
                new Guardians.CreateRequest("ConsentGuardian", "Soyad", "05559990011")))
            .Content.ReadFromJsonAsync<Guardians.GuardianResponse>(TestJson.Options))!;
        await admin.PostAsJsonAsync($"/api/students/{student.Id}/guardians",
            new LinkGuardianToStudent.Request(guardian.Id, "anne", true));

        // docs/10-decisions.md BJ: onay açık doğar; yönetici künyeden kapatınca hiçbir job açılmaz.
        Assert.True(guardian.NotificationConsent);
        (await admin.PatchAsJsonAsync($"/api/guardians/{guardian.Id}",
            new Guardians.UpdateRequest("ConsentGuardian", "Soyad", "05559990011", NotificationConsent: false)))
            .EnsureSuccessStatusCode();

        var enrollment = (await (await admin.PostAsJsonAsync($"/api/students/{student.Id}/enrollments",
                new Enrollments.CreateRequest(teacher.Id, guitar.Id, new DateOnly(2026, 8, 1))))
            .Content.ReadFromJsonAsync<Enrollments.EnrollmentResponse>(TestJson.Options))!;

        var seriesResponse = await admin.PostAsJsonAsync("/api/lesson-series", new LessonSeriesFeatures.CreateRequest(
            enrollment.Id, DayOfWeek.Friday, new TimeOnly(16, 0), 45, DateOnly.FromDateTime(DateTime.UtcNow), null));
        var created = (await seriesResponse.Content.ReadFromJsonAsync<LessonSeriesFeatures.CreateResponse>(TestJson.Options))!;
        Assert.True(created.Generation.Created > 0);

        var jobCount = await db.NotificationJobs.CountAsync(j => j.RecipientPhoneNumber == "+905559990011");
        Assert.Equal(0, jobCount);
    }

    [Fact]
    public async Task Cancelling_a_lesson_cancels_its_pending_reminder()
    {
        await using var db = await _factory.CreateDbContextAsync();
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLessonAsync(admin, "cxlrem");

        var jobBefore = await db.NotificationJobs.SingleAsync(j =>
            j.Type == NotificationJobType.LessonReminder && j.ReferenceId == seeded.LessonId);
        Assert.Equal(NotificationJobStatus.Pending, jobBefore.Status);

        var cancelResponse = await admin.PostAsJsonAsync($"/api/lessons/{seeded.LessonId}/cancel",
            new CancelLesson.Request(CancelLesson.CancelledBy.Guardian, "hastalık"));
        Assert.Equal(HttpStatusCode.OK, cancelResponse.StatusCode);

        var jobAfter = await db.NotificationJobs.AsNoTracking().SingleAsync(j => j.Id == jobBefore.Id);
        Assert.Equal(NotificationJobStatus.Cancelled, jobAfter.Status);
    }

    [Fact]
    public async Task Approving_a_change_request_cancels_old_reminder_and_schedules_new_reminder_and_rescheduled_notice()
    {
        await using var db = await _factory.CreateDbContextAsync();
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLessonAsync(admin, "chgrem");

        var originalLesson = await db.Lessons.AsNoTracking().SingleAsync(l => l.Id == seeded.LessonId);
        var oldJob = await db.NotificationJobs.SingleAsync(j =>
            j.Type == NotificationJobType.LessonReminder && j.ReferenceId == seeded.LessonId);

        var proposedStart = originalLesson.StartAt.AddDays(1);
        var changeResponse = await admin.PostAsJsonAsync($"/api/lessons/{seeded.LessonId}/change-requests",
            new ChangeRequests.CreateRequest("saat çakışması", proposedStart, proposedStart.AddMinutes(45)));
        Assert.Equal(HttpStatusCode.Created, changeResponse.StatusCode);
        var changeRequest = (await changeResponse.Content.ReadFromJsonAsync<ChangeRequests.ChangeRequestResponse>(TestJson.Options))!;

        var approveResponse = await admin.PostAsJsonAsync($"/api/change-requests/{changeRequest.Id}/approve", new { });
        Assert.Equal(HttpStatusCode.OK, approveResponse.StatusCode);
        var approved = (await approveResponse.Content.ReadFromJsonAsync<ChangeRequests.ApproveResponse>(TestJson.Options))!;

        var oldJobAfter = await db.NotificationJobs.AsNoTracking().SingleAsync(j => j.Id == oldJob.Id);
        Assert.Equal(NotificationJobStatus.Cancelled, oldJobAfter.Status);

        var newReminder = await db.NotificationJobs.SingleOrDefaultAsync(j =>
            j.Type == NotificationJobType.LessonReminder && j.ReferenceId == approved.NewLessonId);
        Assert.NotNull(newReminder);
        Assert.Equal(NotificationJobStatus.Pending, newReminder!.Status);

        var rescheduledNotice = await db.NotificationJobs.SingleOrDefaultAsync(j =>
            j.Type == NotificationJobType.LessonRescheduled && j.ReferenceId == approved.NewLessonId);
        Assert.NotNull(rescheduledNotice);
    }

    // Kullanıcı isteği: "program değişince veliye mesaj gitsin." Programı taşımak tek bir dersi
    // değil haftalık programı değiştirir; veliye tek bir mesaj (lesson_rescheduled şablonu) gider,
    // dersin öğretmeni ekranında görür (CLAUDE.md M4).
    [Fact]
    public async Task Rescheduling_a_series_sends_one_schedule_changed_message_and_notifies_the_teacher()
    {
        await using var db = await _factory.CreateDbContextAsync();
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLessonAsync(admin, "prgdeg", teacherEmail: "prgdeg.ogretmen@abdera.test");
        var seriesId = (await db.Lessons.AsNoTracking().SingleAsync(l => l.Id == seeded.LessonId)).LessonSeriesId!.Value;

        var movedResponse = await admin.PostAsJsonAsync($"/api/lesson-series/{seriesId}/reschedule",
            new LessonSeriesFeatures.RescheduleRequest(DayOfWeek.Friday, new TimeOnly(18, 15), 45, null));
        Assert.True(movedResponse.StatusCode == HttpStatusCode.OK, await movedResponse.Content.ReadAsStringAsync());
        var moved = (await movedResponse.Content.ReadFromJsonAsync<LessonSeriesFeatures.CreateResponse>(TestJson.Options))!;

        var job = Assert.Single(await db.NotificationJobs.AsNoTracking()
            .Where(j => j.Type == NotificationJobType.LessonScheduleChanged && j.ReferenceId == moved.Series.Id)
            .ToListAsync());
        Assert.Equal("lesson_series", job.ReferenceType);

        var teacherUserId = (await db.Teachers.AsNoTracking().SingleAsync(t => t.Id == seeded.TeacherId)).UserId;
        Assert.True(await db.StaffNotifications.AnyAsync(n =>
            n.UserId == teacherUserId && n.ReferenceType == "lesson_series" && n.ReferenceId == moved.Series.Id));

        // Dispatcher (test override: saniyede bir) mesajı Fake istemciyle gönderir.
        NotificationJob? finished = null;
        for (var i = 0; i < 30 && finished is null; i++)
        {
            await Task.Delay(500);
            var current = await db.NotificationJobs.AsNoTracking().SingleAsync(j => j.Id == job.Id);
            if (current.Status is NotificationJobStatus.Sent or NotificationJobStatus.Failed) finished = current;
        }
        Assert.NotNull(finished);
        Assert.True(finished!.Status == NotificationJobStatus.Sent, finished.LastError);
        var outbound = await db.WhatsAppMessages.AsNoTracking().SingleAsync(m => m.NotificationJobId == job.Id);
        // Meta'da onaylı lesson_rescheduled şablonu; haftalık bilgi "Yeni saat" satırında.
        Assert.Contains("Ders Saati Değişikliği", outbound.BodySnapshot);
        Assert.Contains("Yeni saat: Her Cuma 18:15 (ilk ders ", outbound.BodySnapshot);
    }

    [Fact]
    public async Task Rescheduling_a_series_sends_nothing_to_a_guardian_without_consent()
    {
        await using var db = await _factory.CreateDbContextAsync();
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLessonAsync(admin, "prgriza");
        var seriesId = (await db.Lessons.AsNoTracking().SingleAsync(l => l.Id == seeded.LessonId)).LessonSeriesId!.Value;
        (await admin.PatchAsJsonAsync($"/api/guardians/{seeded.GuardianId}",
            new Guardians.UpdateRequest("Veliprgriza", "Soyad", seeded.GuardianPhone, NotificationConsent: false)))
            .EnsureSuccessStatusCode();

        var movedResponse = await admin.PostAsJsonAsync($"/api/lesson-series/{seriesId}/reschedule",
            new LessonSeriesFeatures.RescheduleRequest(DayOfWeek.Friday, new TimeOnly(17, 0), 45, null));
        Assert.Equal(HttpStatusCode.OK, movedResponse.StatusCode);
        var moved = (await movedResponse.Content.ReadFromJsonAsync<LessonSeriesFeatures.CreateResponse>(TestJson.Options))!;

        Assert.False(await db.NotificationJobs.AnyAsync(j =>
            j.Type == NotificationJobType.LessonScheduleChanged && j.ReferenceId == moved.Series.Id));
    }

    [Fact]
    public async Task Dispatcher_sends_a_due_job_through_fake_client_and_marks_it_sent()
    {
        await using var db = await _factory.CreateDbContextAsync();
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLessonAsync(admin, "dispatch1");

        var job = await db.NotificationJobs.SingleAsync(j =>
            j.Type == NotificationJobType.LessonReminder && j.ReferenceId == seeded.LessonId);

        await db.Database.ExecuteSqlInterpolatedAsync(
            $"UPDATE notification_jobs SET scheduled_at = {DateTimeOffset.UtcNow.AddMinutes(-1)} WHERE id = {job.Id}");

        // NotificationDispatcher (Notifications:DispatchIntervalSeconds=1 test override'ı)
        // FOR UPDATE SKIP LOCKED ile bu job'ı en geç birkaç saniye içinde işlemeli.
        NotificationJob? sentJob = null;
        for (var i = 0; i < 30 && sentJob is null; i++)
        {
            await Task.Delay(500);
            var current = await db.NotificationJobs.AsNoTracking().SingleAsync(j => j.Id == job.Id);
            if (current.Status is NotificationJobStatus.Sent or NotificationJobStatus.Failed)
            {
                sentJob = current;
            }
        }

        Assert.NotNull(sentJob);
        Assert.Equal(NotificationJobStatus.Sent, sentJob!.Status);
        Assert.NotNull(sentJob.SentAt);

        var outbound = await db.WhatsAppMessages.AsNoTracking()
            .SingleAsync(m => m.NotificationJobId == job.Id);
        Assert.Contains("Ders Hatırlatması", outbound.BodySnapshot);
    }

    [Fact]
    public async Task Payment_reminder_reports_when_it_is_already_queued_and_can_be_resent_on_the_same_job()
    {
        await using var db = await _factory.CreateDbContextAsync();
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLessonAsync(admin, "reminder1");
        var receivable = await CreateReceivableAsync(admin, seeded);

        var farFuture = DateTimeOffset.UtcNow.AddYears(1);
        var phone = PhoneNumberNormalizer.Normalize(seeded.GuardianPhone);
        db.NotificationJobs.Add(NotificationJob.Create(
            NotificationJobType.PaymentReminder, phone, "receivable", receivable.Id, farFuture, DateTimeOffset.UtcNow));
        await db.SaveChangesAsync();
        var jobs = db.NotificationJobs.Where(j => j.Type == NotificationJobType.PaymentReminder && j.ReferenceId == receivable.Id);

        var queued = await SendPaymentReminderAsync(admin, receivable.Id);
        Assert.False(queued.Scheduled);
        Assert.Equal(ReminderScheduleOutcome.AlreadyQueued, queued.Outcome);

        foreach (var status in new[] { NotificationJobStatus.Sent, NotificationJobStatus.Failed, NotificationJobStatus.Cancelled })
        {
            await jobs.ExecuteUpdateAsync(s => s.SetProperty(j => j.Status, status).SetProperty(j => j.ScheduledAt, farFuture));

            var resent = await SendPaymentReminderAsync(admin, receivable.Id);

            Assert.True(resent.Scheduled);
            Assert.Equal(ReminderScheduleOutcome.Scheduled, resent.Outcome);
            Assert.True((await jobs.AsNoTracking().SingleAsync()).ScheduledAt < farFuture);
        }
    }

    [Fact]
    public async Task Payment_reminder_reports_missing_consent_and_missing_guardian()
    {
        await using var db = await _factory.CreateDbContextAsync();
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLessonAsync(admin, "reminder2");
        var receivable = await CreateReceivableAsync(admin, seeded);

        (await admin.PatchAsJsonAsync($"/api/guardians/{seeded.GuardianId}",
            new Guardians.UpdateRequest("Velireminder2", "Soyad", seeded.GuardianPhone, NotificationConsent: false)))
            .EnsureSuccessStatusCode();
        var noConsent = await SendPaymentReminderAsync(admin, receivable.Id);
        Assert.False(noConsent.Scheduled);
        Assert.Equal(ReminderScheduleOutcome.NoConsent, noConsent.Outcome);

        await db.StudentGuardians.Where(sg => sg.StudentId == seeded.StudentId).ExecuteDeleteAsync();
        var noGuardian = await SendPaymentReminderAsync(admin, receivable.Id);
        Assert.False(noGuardian.Scheduled);
        Assert.Equal(ReminderScheduleOutcome.NoGuardian, noGuardian.Outcome);

        Assert.False(await db.NotificationJobs.AnyAsync(j => j.ReferenceId == receivable.Id));
    }

    [Fact]
    public async Task Payment_reminder_is_refused_for_a_paid_receivable()
    {
        await using var db = await _factory.CreateDbContextAsync();
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLessonAsync(admin, "reminder3");
        var receivable = await CreateReceivableAsync(admin, seeded);
        await db.Receivables.Where(r => r.Id == receivable.Id)
            .ExecuteUpdateAsync(s => s.SetProperty(r => r.Status, ReceivableStatus.Paid));

        var response = await admin.PostAsJsonAsync($"/api/receivables/{receivable.Id}/send-reminder", new { });

        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        Assert.False(await db.NotificationJobs.AnyAsync(j => j.ReferenceId == receivable.Id));
    }

    [Fact]
    public async Task Payment_reminder_preview_shows_the_filled_message_without_queuing_anything()
    {
        await using var db = await _factory.CreateDbContextAsync();
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLessonAsync(admin, "preview1");
        var receivable = await CreateReceivableAsync(admin, seeded);

        var preview = await GetReminderPreviewAsync(admin, receivable.Id);

        Assert.Null(preview.Blocker);
        Assert.NotNull(preview.Body);
        Assert.Contains("Öğrencipreview1 Soyad", preview.Body);
        Assert.Contains("Aidat Hatırlatması", preview.Body);
        Assert.DoesNotContain("{{", preview.Body);
        Assert.Equal(PhoneNumberNormalizer.Normalize(seeded.GuardianPhone), preview.RecipientPhoneNumber);
        Assert.False(await db.NotificationJobs.AnyAsync(j => j.ReferenceId == receivable.Id));
    }

    // Veli tek dönemin tutarını görüp kalan borcu bilmiyordu: mesaj kaydın tüm açık aidatlarını ve
    // kalanların toplamını yazar (kısmi ödeme düşülmüş).
    [Fact]
    public async Task Payment_reminder_lists_every_open_period_with_the_remaining_total()
    {
        await using var db = await _factory.CreateDbContextAsync();
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLessonAsync(admin, "pretotal");
        var first = await CreateReceivableAsync(admin, seeded, "2099-05");
        var second = await CreateReceivableAsync(admin, seeded, "2099-06");
        // Kartı olmayan (grup) kayıt: vadesi geçmiş açık aidatlar sayılır.
        await db.Enrollments.Where(e => e.Id == seeded.EnrollmentId)
            .ExecuteUpdateAsync(s => s.SetProperty(e => e.CourseKind, Abdera.Api.Modules.People.Domain.CourseKind.Group));
        await db.Receivables.Where(r => r.Id == first.Id || r.Id == second.Id)
            .ExecuteUpdateAsync(s => s.SetProperty(r => r.DueDate, new DateOnly(2020, 1, 5)));
        // Kayıt açılırken otomatik gelen aylık aidat bu testin konusu değil.
        await db.Receivables.Where(r => r.EnrollmentId == seeded.EnrollmentId && r.Id != first.Id && r.Id != second.Id)
            .ExecuteUpdateAsync(s => s.SetProperty(r => r.Status, ReceivableStatus.Cancelled));
        var payment = new HttpRequestMessage(HttpMethod.Post, $"/api/receivables/{first.Id}/payments")
        {
            Content = JsonContent.Create(new Payments.CreateRequest(500m, new DateOnly(2020, 1, 10), PaymentMethod.Cash, null, null)),
        };
        payment.Headers.Add("Idempotency-Key", $"pretotal-{Guid.NewGuid():N}");
        (await admin.SendAsync(payment)).EnsureSuccessStatusCode();

        var preview = await GetReminderPreviewAsync(admin, second.Id);

        var culture = System.Globalization.CultureInfo.GetCultureInfo("tr-TR");
        Assert.Contains("2099-05 ve 2099-06 dönemi aidatı", preview.Body);
        Assert.Contains($"Tutar: {(first.Amount - 500m + second.Amount).ToString("N2", culture)} TRY", preview.Body);
    }

    [Fact]
    public async Task Payment_reminder_is_not_queued_twice_for_the_same_enrollment()
    {
        await using var db = await _factory.CreateDbContextAsync();
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLessonAsync(admin, "remdup");
        var first = await CreateReceivableAsync(admin, seeded, "2099-05");
        var second = await CreateReceivableAsync(admin, seeded, "2099-06");

        Assert.Equal(ReminderScheduleOutcome.Scheduled, (await SendPaymentReminderAsync(admin, first.Id)).Outcome);
        var duplicate = await SendPaymentReminderAsync(admin, second.Id);

        Assert.False(duplicate.Scheduled);
        Assert.Equal(ReminderScheduleOutcome.AlreadyQueued, duplicate.Outcome);
        Assert.False(await db.NotificationJobs.AnyAsync(j => j.ReferenceId == second.Id));
    }

    [Fact]
    public async Task Payment_reminder_preview_names_the_blocker()
    {
        await using var db = await _factory.CreateDbContextAsync();
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLessonAsync(admin, "preview2");
        var receivable = await CreateReceivableAsync(admin, seeded);

        (await admin.PatchAsJsonAsync($"/api/guardians/{seeded.GuardianId}",
            new Guardians.UpdateRequest("Velipreview2", "Soyad", seeded.GuardianPhone, NotificationConsent: false)))
            .EnsureSuccessStatusCode();
        Assert.Contains("izni kapalı", (await GetReminderPreviewAsync(admin, receivable.Id)).Blocker);

        await db.StudentGuardians.Where(sg => sg.StudentId == seeded.StudentId).ExecuteDeleteAsync();
        var noGuardian = await GetReminderPreviewAsync(admin, receivable.Id);
        Assert.Contains("veli yok", noGuardian.Blocker);
        Assert.Null(noGuardian.Body);
    }

    [Fact]
    public async Task Notification_list_shows_student_of_a_payment_reminder_and_meta_delivery_status()
    {
        await using var db = await _factory.CreateDbContextAsync();
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLessonAsync(admin, "delivery1");
        var receivable = await CreateReceivableAsync(admin, seeded);

        var now = DateTimeOffset.UtcNow;
        var phone = PhoneNumberNormalizer.Normalize(seeded.GuardianPhone);
        var job = NotificationJob.Create(NotificationJobType.PaymentReminder, phone, "receivable", receivable.Id, now.AddYears(5), now);
        db.NotificationJobs.Add(job);
        var providerId = $"wamid.delivery-{Guid.NewGuid():N}";
        db.WhatsAppMessages.Add(WhatsAppMessage.CreateOutbound(job.Id, seeded.GuardianId, null, "metin", providerId, now));
        await db.SaveChangesAsync();
        await db.NotificationJobs.Where(j => j.Id == job.Id).ExecuteUpdateAsync(s => s.SetProperty(j => j.Status, NotificationJobStatus.Sent));

        var before = await FindJobAsync(admin, job.Id);
        Assert.Equal("Öğrencidelivery1 Soyad", before.StudentName);
        Assert.Null(before.DeliveryStatus);

        // Meta webhook sırası garanti değil: "delivered" önce, "sent" sonra gelse de en ileri durum görünür.
        foreach (var status in new[] { "delivered", "sent" })
        {
            (await PostSignedWebhookAsync(System.Text.Json.JsonSerializer.Serialize(new
            {
                entry = new[] { new { changes = new[] { new { value = new
                {
                    statuses = new[] { new { id = providerId, status, recipient_id = phone.TrimStart('+') } },
                } } } } },
            }))).EnsureSuccessStatusCode();
        }

        var after = await FindJobAsync(admin, job.Id);
        Assert.Equal("delivered", after.DeliveryStatus);
        Assert.NotNull(after.DeliveryUpdatedAt);
    }

    private static async Task<SendPaymentReminder.PreviewResponse> GetReminderPreviewAsync(HttpClient admin, Guid receivableId) =>
        (await admin.GetFromJsonAsync<SendPaymentReminder.PreviewResponse>($"/api/receivables/{receivableId}/reminder-preview", TestJson.Options))!;

    private static async Task<Notifications.NotificationJobResponse> FindJobAsync(HttpClient admin, Guid jobId)
    {
        var page = await admin.GetFromJsonAsync<PagedResponse<Notifications.NotificationJobResponse>>(
            "/api/notifications?pageSize=200", TestJson.Options);
        return page!.Items.Single(item => item.Id == jobId);
    }

    [Fact]
    public async Task Rsvp_button_webhook_records_attending_response()
    {
        await using var db = await _factory.CreateDbContextAsync();
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLessonAsync(admin, "rsvpwh");

        var client = _factory.CreateClient();
        var response = await client.PostAsJsonAsync("/api/dev/whatsapp/simulate-rsvp", new
        {
            fromPhoneNumber = seeded.GuardianPhone,
            action = RsvpButtonPayload.AttendingAction,
            lessonId = seeded.LessonId,
        });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        var rsvp = await db.LessonRsvps.SingleAsync(r => r.LessonId == seeded.LessonId && r.GuardianId == seeded.GuardianId);
        Assert.Equal(RsvpResponse.Attending, rsvp.Response);
        Assert.Equal(RsvpSource.WhatsApp, rsvp.Source);

        // Webhook kaydı yalnızca tabloda kalmamalı; öğretmen/yönetici takviminin kullandığı
        // API cevabı da yeni durumu taşımalı.
        var lesson = await GetCalendarLessonAsync(admin, seeded.LessonId);
        Assert.Equal(RsvpResponse.Attending, lesson.RsvpResponse);
    }

    // Faz 3: üçüncü RSVP seçeneği ("Evet ama biraz geç kalacağım").
    [Fact]
    public async Task Rsvp_button_webhook_records_attending_late_response()
    {
        await using var db = await _factory.CreateDbContextAsync();
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLessonAsync(admin, "rsvpwhlate");

        var client = _factory.CreateClient();
        var response = await client.PostAsJsonAsync("/api/dev/whatsapp/simulate-rsvp", new
        {
            fromPhoneNumber = seeded.GuardianPhone,
            action = RsvpButtonPayload.AttendingLateAction,
            lessonId = seeded.LessonId,
        });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        var rsvp = await db.LessonRsvps.SingleAsync(r => r.LessonId == seeded.LessonId && r.GuardianId == seeded.GuardianId);
        Assert.Equal(RsvpResponse.AttendingLate, rsvp.Response);
        Assert.Equal(RsvpSource.WhatsApp, rsvp.Source);

        var lesson = await GetCalendarLessonAsync(admin, seeded.LessonId);
        Assert.Equal(RsvpResponse.AttendingLate, lesson.RsvpResponse);
    }

    [Fact]
    public async Task Rsvp_button_webhook_records_not_attending_and_calendar_reflects_it()
    {
        await using var db = await _factory.CreateDbContextAsync();
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLessonAsync(admin, "rsvpwhno");

        using var client = _factory.CreateClient();
        var response = await client.PostAsJsonAsync("/api/dev/whatsapp/simulate-rsvp", new
        {
            fromPhoneNumber = seeded.GuardianPhone,
            action = RsvpButtonPayload.NotAttendingAction,
            lessonId = seeded.LessonId,
        });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        var rsvp = await db.LessonRsvps.SingleAsync(r => r.LessonId == seeded.LessonId && r.GuardianId == seeded.GuardianId);
        Assert.Equal(RsvpResponse.NotAttending, rsvp.Response);
        Assert.Equal(RsvpSource.WhatsApp, rsvp.Source);

        var lesson = await GetCalendarLessonAsync(admin, seeded.LessonId);
        Assert.Equal(RsvpResponse.NotAttending, lesson.RsvpResponse);
    }

    [Theory]
    [InlineData("ders", "sonraki")]
    [InlineData("okula yaz", "yönetimine iletildi")]
    [InlineData("Ders?", "sonraki")]
    [InlineData("Test", "Hızlı bilgi için")]
    public async Task Deterministic_intent_reply_is_sent_as_outbound_free_text(string incomingText, string expectedSubstring)
    {
        await using var db = await _factory.CreateDbContextAsync();
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLessonAsync(admin, "intent" + incomingText.GetHashCode());

        var client = _factory.CreateClient();
        var response = await client.PostAsJsonAsync("/api/dev/whatsapp/simulate-text", new
        {
            fromPhoneNumber = seeded.GuardianPhone,
            body = incomingText,
        });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        var outbound = await db.WhatsAppMessages.AsNoTracking()
            .Where(m => m.GuardianId == seeded.GuardianId && m.Direction == MessageDirection.Outbound)
            .OrderByDescending(m => m.CreatedAt)
            .FirstAsync();
        Assert.Contains(expectedSubstring, outbound.BodySnapshot, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task Opt_out_disables_consent_cancels_pending_jobs_and_sends_single_confirmation()
    {
        await using var db = await _factory.CreateDbContextAsync();
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLessonAsync(admin, "optout");
        var normalizedPhone = "+90" + seeded.GuardianPhone[1..];

        var pendingBefore = await db.NotificationJobs.CountAsync(j =>
            j.RecipientPhoneNumber == normalizedPhone && j.Status == NotificationJobStatus.Pending);
        Assert.True(pendingBefore > 0);

        var client = _factory.CreateClient();
        var response = await client.PostAsJsonAsync("/api/dev/whatsapp/simulate-text", new
        {
            fromPhoneNumber = seeded.GuardianPhone,
            body = "dur",
        });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        var guardian = await db.Guardians.AsNoTracking().SingleAsync(g => g.Id == seeded.GuardianId);
        Assert.False(guardian.NotificationConsent);

        var pendingAfter = await db.NotificationJobs.CountAsync(j =>
            j.RecipientPhoneNumber == normalizedPhone && j.Status == NotificationJobStatus.Pending);
        Assert.Equal(0, pendingAfter);

        var confirmations = await db.WhatsAppMessages.AsNoTracking()
            .Where(m => m.GuardianId == seeded.GuardianId && m.Direction == MessageDirection.Outbound
                        && m.BodySnapshot.Contains("durduruldu"))
            .CountAsync();
        Assert.Equal(1, confirmations);
    }

    [Fact]
    public async Task Notifications_list_returns_paged_envelope_and_respects_page_size()
    {
        // ARC-3 (docs/13-audit-fix-prompt.md): liste artık Take(200) ile sessizce
        // kesilmiyor, { items, totalCount, page, pageSize } zarfı dönüyor.
        var admin = await CreateAdminClientAsync();
        await SeedLessonAsync(admin, "pageenv");

        var page = await admin.GetFromJsonAsync<PagedResponse<Notifications.NotificationJobResponse>>(
            "/api/notifications?pageSize=1&page=1", TestJson.Options);

        Assert.NotNull(page);
        Assert.True(page!.TotalCount >= 1);
        Assert.True(page.Items.Count <= 1);
        Assert.Equal(1, page.Page);
        Assert.Equal(1, page.PageSize);
    }

    // Kullanıcı isteği: "Gelemiyor ya da Biraz gecikeceğiz cevabı gelirse ilgili öğretmene
    // bildirim olarak gitsin." Ders başına tek satır; yanıt değiştikçe tazelenir ve okunmamışa
    // döner. İlk yanıtı "geliyor" olan ders bildirim doğurmaz.
    [Fact]
    public async Task Negative_rsvp_notifies_the_lesson_teacher_and_follows_later_changes()
    {
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLessonAsync(admin, "rsvpnotice", "rsvp.notice@test.local");
        using var client = _factory.CreateClient();

        async Task TapAsync(string action) => (await client.PostAsJsonAsync("/api/dev/whatsapp/simulate-rsvp", new
        {
            fromPhoneNumber = seeded.GuardianPhone,
            action,
            lessonId = seeded.LessonId,
        })).EnsureSuccessStatusCode();

        async Task<List<StaffNotification>> NoticesAsync()
        {
            await using var db = await _factory.CreateDbContextAsync();
            return await db.StaffNotifications.AsNoTracking()
                .Where(n => n.Type == StaffNotificationType.GuardianRsvp && n.ReferenceId == seeded.LessonId)
                .ToListAsync();
        }

        await TapAsync(RsvpButtonPayload.AttendingAction);
        Assert.Empty(await NoticesAsync());

        await TapAsync(RsvpButtonPayload.NotAttendingAction);
        var notice = Assert.Single(await NoticesAsync());
        Assert.Equal("Veli yanıtı: gelemiyor", notice.Title);
        Assert.Contains("Öğrencirsvpnotice Soyad", notice.Body);
        Assert.Null(notice.ReadAt);

        await using (var db = await _factory.CreateDbContextAsync())
        {
            var teacherUserId = await db.Teachers.Where(t => t.Id == seeded.TeacherId).Select(t => t.UserId).SingleAsync();
            Assert.Equal(teacherUserId, notice.UserId);
            (await db.StaffNotifications.SingleAsync(n => n.Id == notice.Id)).MarkRead(DateTimeOffset.UtcNow);
            await db.SaveChangesAsync();
        }

        await TapAsync(RsvpButtonPayload.AttendingLateAction);
        var late = Assert.Single(await NoticesAsync());
        Assert.Equal(notice.Id, late.Id);
        Assert.Equal("Veli yanıtı: biraz gecikecek", late.Title);
        Assert.Null(late.ReadAt);

        await TapAsync(RsvpButtonPayload.AttendingAction);
        var corrected = Assert.Single(await NoticesAsync());
        Assert.Equal("Veli yanıtını değiştirdi: geliyor", corrected.Title);
        Assert.Null(corrected.ReadAt);
    }

    // docs/10-decisions.md AK: "gelemiyor"/"gecikecek" yanıtı öğretmenin künyesindeki numaraya
    // WhatsApp ile de gider. Ders başına tek job; gönderildikten sonra yanıt yeniden değişirse
    // aynı satır yeniden kuyruğa alınır. Mesaj velinin konuşma geçmişine (whatsapp_messages) yazılmaz.
    [Fact]
    public async Task Negative_rsvp_sends_a_whatsapp_alert_to_the_teacher_phone()
    {
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLessonAsync(admin, "rsvpwa", "rsvp.wa@test.local");
        var teachers = await admin.GetFromJsonAsync<List<Teachers.TeacherResponse>>("/api/teachers", TestJson.Options);
        var teacher = teachers!.Single(t => t.Id == seeded.TeacherId);
        var patch = await admin.PatchAsJsonAsync($"/api/teachers/{seeded.TeacherId}",
            new Teachers.UpdateRequest(teacher.FirstName, teacher.LastName, teacher.Status, teacher.InstrumentIds, "0532 765 43 21"));
        Assert.True(patch.IsSuccessStatusCode, await patch.Content.ReadAsStringAsync());
        // Durum değiştiren kısa PATCH (numarasız) numarayı silmez.
        (await admin.PatchAsJsonAsync($"/api/teachers/{seeded.TeacherId}",
            new Teachers.UpdateRequest(teacher.FirstName, teacher.LastName, teacher.Status, teacher.InstrumentIds))).EnsureSuccessStatusCode();

        using var client = _factory.CreateClient();
        async Task TapAsync(string action) => (await client.PostAsJsonAsync("/api/dev/whatsapp/simulate-rsvp", new
        {
            fromPhoneNumber = seeded.GuardianPhone,
            action,
            lessonId = seeded.LessonId,
        })).EnsureSuccessStatusCode();

        await using var db = await _factory.CreateDbContextAsync();
        async Task<NotificationJob> WaitForSentAsync()
        {
            for (var i = 0; i < 30; i++)
            {
                var current = await db.NotificationJobs.AsNoTracking()
                    .SingleAsync(j => j.Type == NotificationJobType.TeacherRsvpAlert && j.ReferenceId == seeded.LessonId);
                if (current.Status is NotificationJobStatus.Sent or NotificationJobStatus.Failed or NotificationJobStatus.Cancelled) return current;
                await Task.Delay(500);
            }
            throw new TimeoutException("Öğretmen bildirimi gönderilmedi.");
        }

        await TapAsync(RsvpButtonPayload.AttendingAction);
        Assert.False(await db.NotificationJobs.AnyAsync(j => j.Type == NotificationJobType.TeacherRsvpAlert && j.ReferenceId == seeded.LessonId));

        await TapAsync(RsvpButtonPayload.NotAttendingAction);
        var sent = await WaitForSentAsync();
        Assert.True(sent.Status == NotificationJobStatus.Sent, sent.LastError);
        Assert.Equal("+905327654321", sent.RecipientPhoneNumber);
        Assert.Equal("lesson", sent.ReferenceType);
        Assert.False(await db.WhatsAppMessages.AnyAsync(m => m.NotificationJobId == sent.Id));

        await TapAsync(RsvpButtonPayload.AttendingLateAction);
        var resent = await WaitForSentAsync();
        Assert.Equal(sent.Id, resent.Id);
        Assert.True(resent.Status == NotificationJobStatus.Sent, resent.LastError);
        Assert.True(resent.SentAt > sent.SentAt);
    }

    [Fact]
    public async Task Negative_rsvp_opens_no_whatsapp_job_when_the_teacher_has_no_phone()
    {
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLessonAsync(admin, "rsvpnophone", "rsvp.nophone@test.local");
        using var client = _factory.CreateClient();
        (await client.PostAsJsonAsync("/api/dev/whatsapp/simulate-rsvp", new
        {
            fromPhoneNumber = seeded.GuardianPhone,
            action = RsvpButtonPayload.NotAttendingAction,
            lessonId = seeded.LessonId,
        })).EnsureSuccessStatusCode();

        await using var db = await _factory.CreateDbContextAsync();
        Assert.True(await db.StaffNotifications.AnyAsync(n => n.Type == StaffNotificationType.GuardianRsvp && n.ReferenceId == seeded.LessonId));
        Assert.False(await db.NotificationJobs.AnyAsync(j => j.Type == NotificationJobType.TeacherRsvpAlert && j.ReferenceId == seeded.LessonId));
    }

    // Kullanıcı geri bildirimi: liste ekrandaki "Planlanan" sütununa göre kesintisiz, yeniden
    // eskiye akmalı - duruma göre gruplamak tarihi ortada atlatıyordu. Tek ayrım iptaller:
    // aylar sonrasına planlanmış iptal satırları başı doldurmasın diye en sonda kalır.
    [Fact]
    public async Task Notifications_list_is_ordered_by_scheduled_time_newest_first_with_cancelled_last()
    {
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLessonAsync(admin, "siralama");
        var phone = Abdera.Api.Shared.PhoneNumberNormalizer.Normalize(seeded.GuardianPhone);
        // Öbür testlerin satırlarından bağımsız, her zaman "en yeni" olacak kadar ileri bir an.
        var now = DateTimeOffset.UtcNow.AddYears(5);

        NotificationJob Job(DateTimeOffset scheduledAt) => NotificationJob.Create(
            NotificationJobType.PaymentReminder, phone, "ordering-test", Guid.NewGuid(), scheduledAt, now.AddDays(-10));

        var recentSent = Job(now.AddDays(-3));
        recentSent.Claim(now.AddDays(-3));
        recentSent.MarkSent(now.AddDays(-3));
        // Daha erken planlanmış ama daha geç gönderilmiş: sırayı gönderim anı değil plan belirler.
        var earlierPlannedSent = Job(now.AddDays(-5));
        earlierPlannedSent.Claim(now.AddHours(-1));
        earlierPlannedSent.MarkSent(now.AddHours(-1));
        var soonPending = Job(now.AddDays(1));
        var laterPending = Job(now.AddDays(30));
        var farCancelled = Job(now.AddDays(90));
        farCancelled.Cancel(now.AddMinutes(-5));

        await using (var db = await _factory.CreateDbContextAsync())
        {
            db.NotificationJobs.AddRange(farCancelled, soonPending, earlierPlannedSent, laterPending, recentSent);
            await db.SaveChangesAsync();
        }

        var firstPage = await admin.GetFromJsonAsync<PagedResponse<Notifications.NotificationJobResponse>>(
            "/api/notifications?pageSize=1&page=1", TestJson.Options);
        Assert.Equal(laterPending.Id, firstPage!.Items.Single().Id);

        var ids = new List<Guid>();
        for (var pageNumber = 1; ; pageNumber++)
        {
            var page = await admin.GetFromJsonAsync<PagedResponse<Notifications.NotificationJobResponse>>(
                $"/api/notifications?pageSize=50&page={pageNumber}", TestJson.Options);
            ids.AddRange(page!.Items.Select(item => item.Id));
            if (page.Items.Count == 0 || ids.Count >= page.TotalCount) break;
        }

        var mine = new[] { laterPending.Id, soonPending.Id, recentSent.Id, earlierPlannedSent.Id, farCancelled.Id };
        Assert.Equal(mine, ids.Where(mine.Contains).ToArray());
    }

    // docs/10-decisions.md AP: Gönderim kayıtları varsayılan olarak son gönderilenleri gösterir
    // (gerçek olay anına göre yeniden eskiye), sıradakiler en yakından uzağa akar; vadesi geçip
    // gönderilmemiş bekleyen "sıradaki" değil "sorun" sayılır.
    [Fact]
    public async Task Notification_views_split_recent_upcoming_and_problems()
    {
        var admin = await CreateAdminClientAsync();
        var realNow = DateTimeOffset.UtcNow;
        // Olay anları (gönderim/başarısızlık) Recent'te öbür testlerin satırlarının önüne geçsin diye
        // ileride; planlanan tarihler ise geçmişte, varsayılan sıralamayı kullanan testin
        // "en ileri plan benim" varsayımını bozmasın.
        var future = realNow.AddYears(6);
        const string phone = "905550009901";

        NotificationJob Job(DateTimeOffset scheduledAt, DateTimeOffset createdAt) => NotificationJob.Create(
            NotificationJobType.PaymentReminder, phone, "views-test", Guid.NewGuid(), scheduledAt, createdAt);

        var sentLate = Job(realNow.AddDays(-9), realNow.AddDays(-10));
        sentLate.Claim(future.AddHours(-1));
        sentLate.MarkSent(future.AddHours(-1));
        // Planı daha yeni ama gönderimi daha eski: Recent olay anına göre dizer.
        var sentEarly = Job(realNow.AddDays(-1), realNow.AddDays(-10));
        sentEarly.Claim(future.AddDays(-2));
        sentEarly.MarkSent(future.AddDays(-2));
        var failed = Job(realNow.AddDays(-4), realNow.AddDays(-10));
        failed.Claim(future.AddMinutes(-30));
        failed.MarkFailed("boom", 1, future.AddMinutes(-30));
        var soon = Job(realNow.AddDays(1), realNow);
        var later = Job(realNow.AddDays(40), realNow);
        // Gecikmiş (vadesi geçmiş, dokunulmamış) satır burada kurulmaz: testte işçi her saniye
        // döner, satırı alır ve her denemede UpdatedAt'i yenileyerek onu "sırada"ya taşır.
        // Gecikti/sırada ayrımı MessagingDomainTests'te saf birim testiyle korunur.
        var cancelled = Job(realNow.AddDays(3), realNow);
        cancelled.Cancel(realNow);

        await using (var db = await _factory.CreateDbContextAsync())
        {
            db.NotificationJobs.AddRange(later, failed, sentEarly, soon, cancelled, sentLate);
            await db.SaveChangesAsync();
        }

        async Task<List<Notifications.NotificationJobResponse>> AllAsync(string view)
        {
            var items = new List<Notifications.NotificationJobResponse>();
            for (var pageNumber = 1; ; pageNumber++)
            {
                var page = await admin.GetFromJsonAsync<PagedResponse<Notifications.NotificationJobResponse>>(
                    $"/api/notifications?view={view}&pageSize=200&page={pageNumber}", TestJson.Options);
                items.AddRange(page!.Items);
                if (page.Items.Count == 0 || items.Count >= page.TotalCount) return items;
            }
        }

        var mine = new HashSet<Guid> { sentLate.Id, sentEarly.Id, failed.Id, soon.Id, later.Id, cancelled.Id };
        Guid[] Mine(IEnumerable<Notifications.NotificationJobResponse> items) => items.Select(i => i.Id).Where(mine.Contains).ToArray();

        var recentFirstPage = await admin.GetFromJsonAsync<PagedResponse<Notifications.NotificationJobResponse>>(
            "/api/notifications?view=Recent&pageSize=3", TestJson.Options);
        Assert.Equal(new[] { failed.Id, sentLate.Id, sentEarly.Id }, recentFirstPage!.Items.Select(i => i.Id).ToArray());

        Assert.Equal(new[] { soon.Id, later.Id }, Mine(await AllAsync("Upcoming")));
        Assert.Equal(new[] { failed.Id }, Mine(await AllAsync("Problems")));
        Assert.Equal(new[] { cancelled.Id }, Mine(await AllAsync("Cancelled")));

        var summary = await admin.GetFromJsonAsync<Notifications.SummaryResponse>("/api/notifications/summary", TestJson.Options);
        Assert.True(summary!.ProblemCount >= 1);
        Assert.Equal(summary.FailedCount + summary.OverdueCount, summary.ProblemCount);
        Assert.True(summary.UpcomingCount >= 2);
        Assert.NotNull(summary.LastUpcomingAt);
        Assert.True(summary.LastUpcomingAt >= later.ScheduledAt.AddSeconds(-1));
        Assert.True(summary.NextUpcomingAt <= soon.ScheduledAt.AddSeconds(1));
        Assert.True(summary.LessonReminderMinutesBefore > 0);
        Assert.InRange(summary.LessonHorizonMonths, 1, 24);
    }

    // AQ: personel mesajı (yoklama sorusu) ekran içi satırı işaret eder; listede alıcının adı
    // satırın sahibi öğretmenden, öğrenci ve enstrüman satırın dersinden gelir.
    [Fact]
    public async Task Staff_attendance_check_row_shows_teacher_name_and_lesson_student()
    {
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLessonAsync(admin, "personelsatiri", teacherEmail: "personelsatiri@test.local");
        var now = DateTimeOffset.UtcNow;

        NotificationJob job;
        await using (var db = await _factory.CreateDbContextAsync())
        {
            var teacherUserId = await db.Teachers.Where(t => t.Id == seeded.TeacherId).Select(t => t.UserId!.Value).SingleAsync();
            var notification = StaffNotification.Create(
                teacherUserId, StaffNotificationType.AttendanceMissing, "Yoklama bekleniyor", "Ders bitti", "lesson", seeded.LessonId, now);
            db.StaffNotifications.Add(notification);
            job = NotificationJob.Create(NotificationJobType.StaffAttendanceCheck, "905550009902", "staff_notification", notification.Id, now.AddHours(-1), now.AddHours(-2));
            job.Claim(now.AddYears(7));
            // Gönderim anı ileride: Recent'in başında olsun. Plan geçmişte: varsayılan sıralamayı
            // kullanan testin "en ileri plan benim" varsayımını bozmasın.
            job.MarkSent(now.AddYears(7));
            db.NotificationJobs.Add(job);
            await db.SaveChangesAsync();
        }

        var page = await admin.GetFromJsonAsync<PagedResponse<Notifications.NotificationJobResponse>>(
            "/api/notifications?view=Recent&pageSize=20", TestJson.Options);
        var row = page!.Items.Single(item => item.Id == job.Id);

        Assert.Equal("Öğretmenpersonelsatiri Soyad", row.RecipientName);
        Assert.Equal("Öğrencipersonelsatiri Soyad", row.StudentName);
        Assert.Equal("Piyano", row.LessonType);
        Assert.Null(row.GuardianName);
    }

    [Fact]
    public async Task Notification_summary_requires_admin()
    {
        var response = await _factory.CreateClient().GetAsync("/api/notifications/summary");
        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    public async Task Webhook_rejects_request_with_invalid_signature()
    {
        var client = _factory.CreateClient();
        const string body = """{"entry":[]}""";

        var request = new HttpRequestMessage(HttpMethod.Post, "/api/webhooks/whatsapp")
        {
            Content = new StringContent(body, Encoding.UTF8, "application/json"),
        };
        request.Headers.Add("X-Hub-Signature-256", "sha256=0000000000000000000000000000000000000000000000000000000000000000");

        var response = await client.SendAsync(request);

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    public async Task Webhook_subscription_handshake_returns_challenge_only_for_matching_verify_token()
    {
        var client = _factory.CreateClient();

        var valid = await client.GetAsync(
            "/api/webhooks/whatsapp?hub.mode=subscribe" +
            "&hub.verify_token=test-webhook-verify-token" +
            "&hub.challenge=challenge-123");
        var wrongToken = await client.GetAsync(
            "/api/webhooks/whatsapp?hub.mode=subscribe" +
            "&hub.verify_token=wrong" +
            "&hub.challenge=challenge-123");
        var wrongMode = await client.GetAsync(
            "/api/webhooks/whatsapp?hub.mode=unsubscribe" +
            "&hub.verify_token=test-webhook-verify-token" +
            "&hub.challenge=challenge-123");

        Assert.Equal(HttpStatusCode.OK, valid.StatusCode);
        Assert.Equal("text/plain", valid.Content.Headers.ContentType?.MediaType);
        Assert.Equal("challenge-123", await valid.Content.ReadAsStringAsync());
        Assert.Equal(HttpStatusCode.Forbidden, wrongToken.StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, wrongMode.StatusCode);
    }

    [Fact]
    public async Task Validly_signed_webhook_from_unknown_guardian_is_recorded_as_failed_without_business_effect()
    {
        await using var db = await _factory.CreateDbContextAsync();
        var messageId = $"wamid.unknown-{Guid.NewGuid():N}";
        var body = BuildTextWebhook(messageId, "905559999998", "ders");

        var response = await PostSignedWebhookAsync(body);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode); // Meta tekrar denemesin.
        var webhookEvent = await db.WhatsAppWebhookEvents.AsNoTracking()
            .SingleAsync(item => item.ProviderEventId == messageId);
        Assert.Equal(WebhookEventStatus.Failed, webhookEvent.Status);
        Assert.Contains("veli bulunamadı", webhookEvent.ProcessingError, StringComparison.OrdinalIgnoreCase);
        Assert.False(await db.WhatsAppMessages.AnyAsync(item => item.ProviderMessageId == messageId));
    }

    [Fact]
    public async Task Validly_signed_webhook_from_non_turkish_number_returns_ok_and_is_recorded_as_failed()
    {
        // Meta panelindeki "Test" butonu örnek mesajı bir ABD numarasından gönderir.
        await using var db = await _factory.CreateDbContextAsync();
        var messageId = $"wamid.foreign-{Guid.NewGuid():N}";
        var body = BuildTextWebhook(messageId, "16315551181", "this is a text message");

        var response = await PostSignedWebhookAsync(body);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var webhookEvent = await db.WhatsAppWebhookEvents.AsNoTracking()
            .SingleAsync(item => item.ProviderEventId == messageId);
        Assert.Equal(WebhookEventStatus.Failed, webhookEvent.Status);
        Assert.Contains("veli bulunamadı", webhookEvent.ProcessingError, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task Intent_reply_that_cannot_be_sent_marks_webhook_event_failed_with_reason()
    {
        await using var db = await _factory.CreateDbContextAsync();
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLessonAsync(admin, "intent-send-fail");
        var messageId = $"wamid.sendfail-{Guid.NewGuid():N}";
        var body = BuildTextWebhook(messageId, "90" + seeded.GuardianPhone[1..], "ders");
        var disabledFactory = _factory.WithWebHostBuilder(builder => builder.ConfigureTestServices(services =>
        {
            services.RemoveAll<IWhatsAppClient>();
            services.AddSingleton<IWhatsAppClient, DisabledWhatsAppClient>();
        }));

        var response = await PostSignedWebhookAsync(body, disabledFactory.CreateClient());

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var webhookEvent = await db.WhatsAppWebhookEvents.AsNoTracking()
            .SingleAsync(item => item.ProviderEventId == messageId);
        Assert.Equal(WebhookEventStatus.Failed, webhookEvent.Status);
        Assert.Contains("devre dışı", webhookEvent.ProcessingError, StringComparison.OrdinalIgnoreCase);
        Assert.True(await db.WhatsAppMessages.AnyAsync(item =>
            item.ProviderMessageId == messageId && item.Direction == MessageDirection.Inbound));
        // Yalnızca intent yanıtı aranır: seri bugün 17:00'den önce başladıysa arka plandaki
        // dispatcher aynı veliye gerçekten bir ders hatırlatması ("... dersi bugün") gönderir. O
        // mesaj bir NotificationJob'a bağlıdır; intent yanıtı değildir (CI'da Çarşamba akşamı düştü).
        Assert.False(await db.WhatsAppMessages.AnyAsync(item =>
            item.GuardianId == seeded.GuardianId && item.Direction == MessageDirection.Outbound &&
            item.NotificationJobId == null && item.BodySnapshot.Contains("dersi")));
    }

    // BJ: ders programı veliden önce açılmışsa hatırlatmalar veli bağlanınca kurulur - onay açık
    // doğduğu için yöneticinin kutuya dokunmasını beklemez.
    [Fact]
    public async Task Linking_a_new_guardian_schedules_reminders_for_lessons_already_in_the_calendar()
    {
        await using var db = await _factory.CreateDbContextAsync();
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLessonAsync(admin, "late-guardian");
        // Velisiz öğrenci durumu: bağ ve o veliye kurulmuş job'lar yok.
        await db.StudentGuardians.Where(link => link.StudentId == seeded.StudentId).ExecuteDeleteAsync();
        await db.NotificationJobs.Where(j => j.ReferenceId == seeded.LessonId).ExecuteDeleteAsync();

        var guardianPhone = $"0555{TestPhones.NextDigits()}";
        var guardian = (await (await admin.PostAsJsonAsync("/api/guardians",
                new Guardians.CreateRequest("Sonradan", "Veli", guardianPhone)))
            .Content.ReadFromJsonAsync<Guardians.GuardianResponse>(TestJson.Options))!;
        Assert.True(guardian.NotificationConsent);
        (await admin.PostAsJsonAsync($"/api/students/{seeded.StudentId}/guardians",
            new LinkGuardianToStudent.Request(guardian.Id, "baba", true))).EnsureSuccessStatusCode();

        Assert.True(await db.NotificationJobs.AnyAsync(j =>
            j.Type == NotificationJobType.LessonReminder && j.ReferenceId == seeded.LessonId &&
            j.RecipientPhoneNumber == guardian.PhoneNumber && j.Status == NotificationJobStatus.Pending));
    }

    // BJ2: kapalı duran mevcut veliler bir kez açılır; "dur" yazan ve yöneticinin kapattığı kapalı kalır.
    [Fact]
    public async Task Consent_backfill_opens_guardians_nobody_turned_off_and_schedules_their_reminders()
    {
        var admin = await CreateAdminClientAsync();
        var untouched = await SeedLessonAsync(admin, "backfill-open");
        var optedOut = await SeedLessonAsync(admin, "backfill-dur");
        var closedByAdmin = await SeedLessonAsync(admin, "backfill-admin");

        (await PostSignedWebhookAsync(BuildTextWebhook(
            $"wamid.backfill-{Guid.NewGuid():N}", "90" + optedOut.GuardianPhone[1..], "dur"))).EnsureSuccessStatusCode();
        (await admin.PatchAsJsonAsync($"/api/guardians/{closedByAdmin.GuardianId}",
            new Guardians.UpdateRequest("Velibackfill-admin", "Soyad", closedByAdmin.GuardianPhone, NotificationConsent: false)))
            .EnsureSuccessStatusCode();
        await using (var setup = await _factory.CreateDbContextAsync())
        {
            // Eski varsayılanla kapalı doğmuş veli: kimse karar vermemiş, hatırlatması kurulmamış.
            await setup.Guardians.Where(g => g.Id == untouched.GuardianId)
                .ExecuteUpdateAsync(s => s.SetProperty(g => g.NotificationConsent, false));
            await setup.NotificationJobs.Where(j => j.ReferenceId == untouched.LessonId).ExecuteDeleteAsync();
        }

        using (var scope = _factory.Services.CreateScope())
        {
            var scoped = scope.ServiceProvider.GetRequiredService<AbderaDbContext>();
            await GuardianConsentBackfill.OpenAllAsync(scoped,
                scope.ServiceProvider.GetRequiredService<IClock>(), scope.ServiceProvider.GetRequiredService<INotificationScheduler>());
            await scoped.SaveChangesAsync();
        }

        await using var db = await _factory.CreateDbContextAsync();
        async Task<bool> ConsentOf(Guid id) => (await db.Guardians.AsNoTracking().SingleAsync(g => g.Id == id)).NotificationConsent;
        Assert.True(await ConsentOf(untouched.GuardianId));
        Assert.False(await ConsentOf(optedOut.GuardianId));
        Assert.False(await ConsentOf(closedByAdmin.GuardianId));
        Assert.True(await db.NotificationJobs.AnyAsync(j =>
            j.ReferenceId == untouched.LessonId && j.Status == NotificationJobStatus.Pending));
        Assert.True(await db.AuditLogs.AnyAsync(a =>
            a.Action == "guardian.notification_consent_changed" && a.EntityId == untouched.GuardianId && a.ActorUserId == null));
    }

    [Fact]
    public async Task Turning_consent_off_cancels_pending_jobs_and_turning_it_on_restores_lesson_reminders()
    {
        await using var db = await _factory.CreateDbContextAsync();
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLessonAsync(admin, "consent-toggle");
        var phone = "+90" + seeded.GuardianPhone[1..];
        Assert.True(await db.NotificationJobs.AnyAsync(j => j.RecipientPhoneNumber == phone && j.Status == NotificationJobStatus.Pending));

        var off = await admin.PatchAsJsonAsync($"/api/guardians/{seeded.GuardianId}",
            new Guardians.UpdateRequest($"Veliconsent-toggle", "Soyad", seeded.GuardianPhone, NotificationConsent: false));
        Assert.Equal(HttpStatusCode.OK, off.StatusCode);
        Assert.False((await off.Content.ReadFromJsonAsync<Guardians.GuardianResponse>(TestJson.Options))!.NotificationConsent);
        Assert.False(await db.NotificationJobs.AnyAsync(j => j.RecipientPhoneNumber == phone && j.Status == NotificationJobStatus.Pending));
        Assert.True(await db.AuditLogs.AnyAsync(a =>
            a.Action == "guardian.notification_consent_changed" && a.EntityId == seeded.GuardianId));

        // Aynı ders için iptal edilmiş hatırlatma UNIQUE kısıtına takılmadan geri kuyruğa alınır.
        var on = await admin.PatchAsJsonAsync($"/api/guardians/{seeded.GuardianId}",
            new Guardians.UpdateRequest($"Veliconsent-toggle", "Soyad", seeded.GuardianPhone, NotificationConsent: true));
        Assert.Equal(HttpStatusCode.OK, on.StatusCode);
        var reminder = await db.NotificationJobs.AsNoTracking().SingleAsync(j =>
            j.Type == NotificationJobType.LessonReminder && j.ReferenceId == seeded.LessonId);
        Assert.Equal(NotificationJobStatus.Pending, reminder.Status);
    }

    [Fact]
    public async Task Guardian_update_without_consent_field_leaves_consent_unchanged()
    {
        await using var db = await _factory.CreateDbContextAsync();
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLessonAsync(admin, "consent-untouched");

        // Öğretmenin iletişim düzenlemesi alanı hiç göndermez; onay açık kalmalı.
        var response = await admin.PatchAsJsonAsync($"/api/guardians/{seeded.GuardianId}",
            new { firstName = "Yeni", lastName = "Ad", phoneNumber = seeded.GuardianPhone });

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.True((await db.Guardians.AsNoTracking().SingleAsync(g => g.Id == seeded.GuardianId)).NotificationConsent);
    }

    [Fact]
    public async Task Guardian_without_consent_gets_no_intent_reply_and_event_records_why()
    {
        await using var db = await _factory.CreateDbContextAsync();
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLessonAsync(admin, "consent-reply");
        (await admin.PatchAsJsonAsync($"/api/guardians/{seeded.GuardianId}",
            new Guardians.UpdateRequest("Veliconsent-reply", "Soyad", seeded.GuardianPhone, NotificationConsent: false)))
            .EnsureSuccessStatusCode();
        var messageId = $"wamid.noconsent-{Guid.NewGuid():N}";

        var response = await PostSignedWebhookAsync(BuildTextWebhook(messageId, "90" + seeded.GuardianPhone[1..], "ders"));

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var webhookEvent = await db.WhatsAppWebhookEvents.AsNoTracking().SingleAsync(e => e.ProviderEventId == messageId);
        Assert.Equal(WebhookEventStatus.Failed, webhookEvent.Status);
        Assert.Contains("onayı kapalı", webhookEvent.ProcessingError, StringComparison.OrdinalIgnoreCase);
        Assert.False(await db.WhatsAppMessages.AnyAsync(m =>
            m.GuardianId == seeded.GuardianId && m.Direction == MessageDirection.Outbound));
    }

    [Fact]
    public async Task Tampered_RSVP_payload_is_failed_closed_and_does_not_create_response()
    {
        await using var db = await _factory.CreateDbContextAsync();
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLessonAsync(admin, "webhook-tampered-rsvp");
        var messageId = $"wamid.tampered-{Guid.NewGuid():N}";
        var body = System.Text.Json.JsonSerializer.Serialize(new
        {
            entry = new[]
            {
                new
                {
                    changes = new[]
                    {
                        new
                        {
                            value = new
                            {
                                messages = new[]
                                {
                                    new
                                    {
                                        id = messageId,
                                        from = "90" + seeded.GuardianPhone[1..],
                                        type = "button",
                                        button = new
                                        {
                                            text = "Geliyorum",
                                            payload = "rsvp_attending.tampered-reference.tampered-signature",
                                        },
                                    },
                                },
                            },
                        },
                    },
                },
            },
        });

        var response = await PostSignedWebhookAsync(body);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode); // Geçersiz payload kalıcıdır; retry yararsız.
        var webhookEvent = await db.WhatsAppWebhookEvents.AsNoTracking()
            .SingleAsync(item => item.ProviderEventId == messageId);
        Assert.Equal(WebhookEventStatus.Failed, webhookEvent.Status);
        Assert.Contains("imzası geçersiz", webhookEvent.ProcessingError, StringComparison.OrdinalIgnoreCase);
        Assert.False(await db.LessonRsvps.AnyAsync(item =>
            item.LessonId == seeded.LessonId && item.GuardianId == seeded.GuardianId));
    }

    [Fact]
    public async Task Webhook_does_not_reprocess_a_duplicate_provider_event_id()
    {
        await using var db = await _factory.CreateDbContextAsync();
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLessonAsync(admin, "webhookidem");

        var messageId = $"wamid.idem-test-{Guid.NewGuid():N}";
        var body = System.Text.Json.JsonSerializer.Serialize(new
        {
            entry = new[]
            {
                new
                {
                    changes = new[]
                    {
                        new
                        {
                            value = new
                            {
                                messages = new[]
                                {
                                    new
                                    {
                                        id = messageId,
                                        from = "90" + seeded.GuardianPhone[1..],
                                        type = "text",
                                        text = new { body = "aidat" },
                                    },
                                },
                            },
                        },
                    },
                },
            },
        });

        // AbderaWebApplicationFactory'nin test override'ındaki WhatsApp:AppSecret ile aynı
        // anahtarla imzalıyoruz (SEC-1 sonrası boş anahtar Webhooks.cs'te fail-closed).
        var signature = "sha256=" + Convert.ToHexStringLower(
            HMACSHA256.HashData(Encoding.UTF8.GetBytes("test-webhook-app-secret"), Encoding.UTF8.GetBytes(body)));

        async Task<HttpResponseMessage> PostOnceAsync()
        {
            var client = _factory.CreateClient();
            var request = new HttpRequestMessage(HttpMethod.Post, "/api/webhooks/whatsapp")
            {
                Content = new StringContent(body, Encoding.UTF8, "application/json"),
            };
            request.Headers.Add("X-Hub-Signature-256", signature);
            return await client.SendAsync(request);
        }

        var first = await PostOnceAsync();
        Assert.Equal(HttpStatusCode.OK, first.StatusCode);
        var second = await PostOnceAsync();
        Assert.Equal(HttpStatusCode.OK, second.StatusCode);

        var eventCount = await db.WhatsAppWebhookEvents.CountAsync(e => e.ProviderEventId == messageId);
        Assert.Equal(1, eventCount);

        var inboundCount = await db.WhatsAppMessages.CountAsync(m => m.GuardianId == seeded.GuardianId && m.BodySnapshot == "aidat");
        Assert.Equal(1, inboundCount);
    }

    // Panelden "WhatsApp'ı dene": veliye ait olmayan numaraya (onay kapısını aşmadan değil, kendi yoluyla)
    // gider, audit_log'a yalnızca son 4 haneyle yazılır, yalnızca Admin kullanır ve 10 dakikada 5 ile sınırlıdır.
    // Tek testte, çünkü sınır yönetici başına paylaşılan audit_log'dan sayılır.
    [Fact]
    public async Task Admin_can_send_a_test_message_to_any_number_and_it_is_audited_and_rate_limited()
    {
        var anonymous = _factory.CreateClient();
        var denied = await anonymous.PostAsJsonAsync("/api/whatsapp/test-message", new TestMessage.Request("0533 157 35 20"));
        Assert.Equal(HttpStatusCode.Unauthorized, denied.StatusCode);

        var admin = await CreateAdminClientAsync();
        var invalid = await admin.PostAsJsonAsync("/api/whatsapp/test-message", new TestMessage.Request("123"));
        Assert.Equal(HttpStatusCode.BadRequest, invalid.StatusCode);

        var ok = await admin.PostAsJsonAsync("/api/whatsapp/test-message", new TestMessage.Request("0533 157 35 20"));
        Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
        var body = (await ok.Content.ReadFromJsonAsync<TestMessage.Response>(TestJson.Options))!;
        Assert.True(body.Success);

        await using var db = await _factory.CreateDbContextAsync();
        var audit = await db.AuditLogs.AsNoTracking().SingleAsync(a => a.Action == "whatsapp.test_message");
        Assert.Contains("3520", audit.AfterJson);
        Assert.DoesNotContain("533157", audit.AfterJson);

        var statuses = new List<HttpStatusCode>();
        for (var i = 0; i < 5; i++)
        {
            statuses.Add((await admin.PostAsJsonAsync("/api/whatsapp/test-message", new TestMessage.Request("0533 157 35 20"))).StatusCode);
        }
        Assert.Equal(HttpStatusCode.TooManyRequests, statuses[^1]);
    }

    // Faz 3: otomasyon ayarı değişince bekleyen (henüz gönderilmemiş) LessonReminder job'larının
    // scheduled_at'i dersin gerçek başlangıç saatine göre yeniden hesaplanmalı.
    [Fact]
    public async Task Updating_reminder_minutes_reschedules_pending_lesson_reminder_jobs()
    {
        await using var db = await _factory.CreateDbContextAsync();
        var admin = await CreateAdminClientAsync();

        // Ayar tüm test sınıfının paylaştığı gerçek bir singleton satır (NotificationAutomationSettings) -
        // başka bir testin bıraktığı değere bağımlı olmamak için önce bilinen bir temel duruma
        // (60 dk, açık) sıfırlanır, ondan sonra ders üretilir.
        await admin.PutAsJsonAsync("/api/notification-automation-settings",
            new AutomationSettings.UpdateRequest(LessonReminderMinutesBefore: 60, IsEnabled: true, AllowAttendingLateResponse: true));
        var seeded = await SeedLessonAsync(admin, "automin");

        var jobBefore = await db.NotificationJobs.AsNoTracking()
            .SingleAsync(j => j.Type == NotificationJobType.LessonReminder && j.ReferenceId == seeded.LessonId);
        var lesson = await db.Lessons.AsNoTracking().SingleAsync(l => l.Id == seeded.LessonId);
        Assert.Equal(lesson.StartAt.AddMinutes(-60), jobBefore.ScheduledAt);

        var updateResponse = await admin.PutAsJsonAsync("/api/notification-automation-settings",
            new AutomationSettings.UpdateRequest(LessonReminderMinutesBefore: 120, IsEnabled: true, AllowAttendingLateResponse: true));
        Assert.Equal(HttpStatusCode.OK, updateResponse.StatusCode);

        var jobAfter = await db.NotificationJobs.AsNoTracking()
            .SingleAsync(j => j.Type == NotificationJobType.LessonReminder && j.ReferenceId == seeded.LessonId);
        Assert.Equal(lesson.StartAt.AddMinutes(-120), jobAfter.ScheduledAt);
        Assert.Equal(NotificationJobStatus.Pending, jobAfter.Status);

        // Sıradaki ders üretimi de artık yeni süreyi kullanmalı (kalıcı ayar, tek seferlik değil).
        var secondSeriesResponse = await admin.PostAsJsonAsync("/api/lesson-series", new LessonSeriesFeatures.CreateRequest(
            await AddSpareEnrollmentAsync(admin, seeded, 0), DayOfWeek.Friday, new TimeOnly(12, 0), 45, DateOnly.FromDateTime(DateTime.UtcNow), null));
        Assert.Equal(HttpStatusCode.Created, secondSeriesResponse.StatusCode);
        var created = (await secondSeriesResponse.Content.ReadFromJsonAsync<LessonSeriesFeatures.CreateResponse>(TestJson.Options))!;
        var newLessonIds = await db.Lessons.AsNoTracking()
            .Where(l => l.LessonSeriesId == created.Series.Id).Select(l => l.Id).ToListAsync();
        var newJobs = await db.NotificationJobs.AsNoTracking()
            .Where(j => j.Type == NotificationJobType.LessonReminder && newLessonIds.Contains(j.ReferenceId))
            .ToListAsync();
        var newLessons = await db.Lessons.AsNoTracking().Where(l => newLessonIds.Contains(l.Id)).ToDictionaryAsync(l => l.Id);
        Assert.All(newJobs, job => Assert.Equal(newLessons[job.ReferenceId].StartAt.AddMinutes(-120), job.ScheduledAt));
    }

    // Faz 3: otomasyon kapatılınca bekleyen hatırlatmalar iptal edilir, yeniden açılana kadar
    // yeni ders üretimi de reminder job'ı kurmaz.
    [Fact]
    public async Task Disabling_automation_cancels_pending_jobs_and_blocks_new_lesson_reminders()
    {
        await using var db = await _factory.CreateDbContextAsync();
        var admin = await CreateAdminClientAsync();

        // Bkz. yukarıdaki test - paylaşılan singleton ayarı bilinen bir temel duruma (açık)
        // sıfırlanır ki seed sırasında gerçekten bir hatırlatma job'ı kurulsun.
        await admin.PutAsJsonAsync("/api/notification-automation-settings",
            new AutomationSettings.UpdateRequest(LessonReminderMinutesBefore: 60, IsEnabled: true, AllowAttendingLateResponse: true));
        var seeded = await SeedLessonAsync(admin, "autooff");

        var disableResponse = await admin.PutAsJsonAsync("/api/notification-automation-settings",
            new AutomationSettings.UpdateRequest(LessonReminderMinutesBefore: 120, IsEnabled: false, AllowAttendingLateResponse: true));
        Assert.Equal(HttpStatusCode.OK, disableResponse.StatusCode);

        var seededLessonIds = await db.Lessons.AsNoTracking().Where(l => l.StudentId == seeded.StudentId).Select(l => l.Id).ToListAsync();
        var existingJobs = await db.NotificationJobs.AsNoTracking()
            .Where(j => j.Type == NotificationJobType.LessonReminder && seededLessonIds.Contains(j.ReferenceId))
            .ToListAsync();
        Assert.NotEmpty(existingJobs);
        Assert.All(existingJobs, j => Assert.Equal(NotificationJobStatus.Cancelled, j.Status));

        var newSeriesResponse = await admin.PostAsJsonAsync("/api/lesson-series", new LessonSeriesFeatures.CreateRequest(
            await AddSpareEnrollmentAsync(admin, seeded, 0), DayOfWeek.Saturday, new TimeOnly(11, 0), 45, DateOnly.FromDateTime(DateTime.UtcNow), null));
        Assert.Equal(HttpStatusCode.Created, newSeriesResponse.StatusCode);
        var created = (await newSeriesResponse.Content.ReadFromJsonAsync<LessonSeriesFeatures.CreateResponse>(TestJson.Options))!;
        var newLessonIds = await db.Lessons.AsNoTracking()
            .Where(l => l.LessonSeriesId == created.Series.Id).Select(l => l.Id).ToListAsync();
        var newJobCount = await db.NotificationJobs.CountAsync(j => j.Type == NotificationJobType.LessonReminder && newLessonIds.Contains(j.ReferenceId));
        Assert.Equal(0, newJobCount);

        // Yeniden açılınca yeni üretilen dersler tekrar hatırlatma job'ı almalı ve
        // ileri tarihli mevcut derslerin iptal edilmiş hatırlatmaları geri gelmeli (BA).
        var enableResponse = await admin.PutAsJsonAsync("/api/notification-automation-settings",
            new AutomationSettings.UpdateRequest(LessonReminderMinutesBefore: 120, IsEnabled: true, AllowAttendingLateResponse: true));
        Assert.Equal(HttpStatusCode.OK, enableResponse.StatusCode);
        var weekAhead = DateTimeOffset.UtcNow.AddDays(7);
        var futureLessonId = await db.Lessons.Where(l => newLessonIds.Contains(l.Id) && l.StartAt > weekAhead).Select(l => l.Id).FirstAsync();
        var restoredJob = await db.NotificationJobs.AsNoTracking().SingleAsync(j =>
            j.Type == NotificationJobType.LessonReminder && j.ReferenceId == futureLessonId);
        Assert.Equal(NotificationJobStatus.Pending, restoredJob.Status);

        var reEnabledSeriesResponse = await admin.PostAsJsonAsync("/api/lesson-series", new LessonSeriesFeatures.CreateRequest(
            await AddSpareEnrollmentAsync(admin, seeded, 1), DayOfWeek.Sunday, new TimeOnly(11, 0), 45, DateOnly.FromDateTime(DateTime.UtcNow), null));
        Assert.Equal(HttpStatusCode.Created, reEnabledSeriesResponse.StatusCode);
        var reEnabledCreated = (await reEnabledSeriesResponse.Content.ReadFromJsonAsync<LessonSeriesFeatures.CreateResponse>(TestJson.Options))!;
        var reEnabledLessonIds = await db.Lessons.AsNoTracking()
            .Where(l => l.LessonSeriesId == reEnabledCreated.Series.Id).Select(l => l.Id).ToListAsync();
        var reEnabledJobCount = await db.NotificationJobs.CountAsync(j => j.Type == NotificationJobType.LessonReminder && reEnabledLessonIds.Contains(j.ReferenceId));
        Assert.Equal(reEnabledLessonIds.Count, reEnabledJobCount);
    }

    [Fact]
    public async Task Webhook_event_log_shows_sender_text_and_failure_reason()
    {
        var admin = await CreateAdminClientAsync();
        var messageId = $"wamid.log-{Guid.NewGuid():N}";
        (await PostSignedWebhookAsync(BuildTextWebhook(messageId, "905559999997", "test"))).EnsureSuccessStatusCode();

        var page = await admin.GetFromJsonAsync<PagedResponse<WebhookEventLog.WebhookEventResponse>>(
            "/api/notifications/webhook-events?status=Failed&pageSize=100", TestJson.Options);

        var item = page!.Items.Single(e => e.Text == "test" && e.FromPhoneNumber == "+905559999997");
        Assert.Equal(WebhookEventStatus.Failed, item.Status);
        Assert.Contains("veli bulunamadı", item.ProcessingError, StringComparison.OrdinalIgnoreCase);
        Assert.Null(item.GuardianName);
    }

    [Fact]
    public async Task Webhook_event_log_surfaces_meta_delivery_error()
    {
        var admin = await CreateAdminClientAsync();
        var outboundId = $"wamid.status-{Guid.NewGuid():N}";
        var body = System.Text.Json.JsonSerializer.Serialize(new
        {
            entry = new[] { new { changes = new[] { new { value = new
            {
                statuses = new[] { new
                {
                    id = outboundId,
                    status = "failed",
                    recipient_id = "905559999996",
                    errors = new[] { new { code = 131047, title = "Re-engagement message", error_data = new { details = "24h window closed" } } },
                } },
            } } } } },
        });
        (await PostSignedWebhookAsync(body)).EnsureSuccessStatusCode();

        var page = await admin.GetFromJsonAsync<PagedResponse<WebhookEventLog.WebhookEventResponse>>(
            "/api/notifications/webhook-events?pageSize=100", TestJson.Options);

        Assert.Contains(page!.Items, e => e.DeliveryStatus == "failed" && e.DeliveryError == "131047 - Re-engagement message - 24h window closed");
    }

    [Fact]
    public async Task Webhook_event_log_is_admin_only()
    {
        var anonymous = _factory.CreateClient();
        var response = await anonymous.GetAsync("/api/notifications/webhook-events");
        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    private static async Task<Receivables.ReceivableResponse> CreateReceivableAsync(HttpClient admin, SeededLesson seeded, string period = "2099-05")
    {
        var response = await admin.PostAsJsonAsync("/api/receivables", new Receivables.CreateRequest(seeded.EnrollmentId, period));
        response.EnsureSuccessStatusCode();
        return (await response.Content.ReadFromJsonAsync<Receivables.ReceivableResponse>(TestJson.Options))!;
    }

    private static async Task<SendPaymentReminder.Response> SendPaymentReminderAsync(HttpClient admin, Guid receivableId)
    {
        var response = await admin.PostAsJsonAsync($"/api/receivables/{receivableId}/send-reminder", new { });
        response.EnsureSuccessStatusCode();
        return (await response.Content.ReadFromJsonAsync<SendPaymentReminder.Response>(TestJson.Options))!;
    }

    private async Task<HttpResponseMessage> PostSignedWebhookAsync(string body, HttpClient? client = null)
    {
        var signature = "sha256=" + Convert.ToHexStringLower(
            HMACSHA256.HashData(
                Encoding.UTF8.GetBytes("test-webhook-app-secret"),
                Encoding.UTF8.GetBytes(body)));
        var request = new HttpRequestMessage(HttpMethod.Post, "/api/webhooks/whatsapp")
        {
            Content = new StringContent(body, Encoding.UTF8, "application/json"),
        };
        request.Headers.Add("X-Hub-Signature-256", signature);
        return await (client ?? _factory.CreateClient()).SendAsync(request);
    }

    private static async Task<Calendar.LessonResponse> GetCalendarLessonAsync(HttpClient admin, Guid lessonId)
    {
        var from = Uri.EscapeDataString(DateTimeOffset.UtcNow.AddDays(-1).ToString("O"));
        var to = Uri.EscapeDataString(DateTimeOffset.UtcNow.AddDays(90).ToString("O"));
        var lessons = await admin.GetFromJsonAsync<List<Calendar.LessonResponse>>(
            $"/api/calendar?from={from}&to={to}", TestJson.Options);
        return lessons!.Single(item => item.Id == lessonId);
    }

    private static string BuildTextWebhook(string messageId, string from, string text) =>
        System.Text.Json.JsonSerializer.Serialize(new
        {
            entry = new[]
            {
                new
                {
                    changes = new[]
                    {
                        new
                        {
                            value = new
                            {
                                messages = new[]
                                {
                                    new
                                    {
                                        id = messageId,
                                        from,
                                        type = "text",
                                        text = new { body = text },
                                    },
                                },
                            },
                        },
                    },
                },
            },
        });
}
