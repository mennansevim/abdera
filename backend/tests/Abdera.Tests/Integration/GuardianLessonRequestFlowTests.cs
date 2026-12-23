using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Abdera.Api.Modules.Auth.Features;
using Abdera.Api.Modules.Billing.Domain;
using Abdera.Api.Modules.Billing.Features;
using Abdera.Api.Modules.Messaging.Domain;
using Abdera.Api.Modules.People.Domain;
using Abdera.Api.Modules.People.Features;
using Abdera.Api.Modules.Scheduling.Domain;
using Abdera.Api.Modules.Scheduling.Features;
using Abdera.Api.Shared;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Abdera.Tests.Integration;

// docs/10-decisions.md BI: velinin ders iptali ve telafi saati isteği talep olarak düşer, takvim ancak
// yönetici onaylayınca değişir. 24 saat kuralı talebin açıldığı ana göre işler.
public class GuardianLessonRequestFlowTests(AbderaWebApplicationFactory factory) : IClassFixture<AbderaWebApplicationFactory>
{
    private IClock Clock => factory.Services.GetRequiredService<IClock>();

    private record Family(Guid StudentId, Guid GuardianId, Guid TeacherId, Guid InstrumentId, Guid EnrollmentId, HttpClient Portal);

    private async Task<HttpClient> AdminAsync()
    {
        var client = factory.CreateClient();
        (await client.PostAsJsonAsync("/api/auth/login", new Login.Request("admin@test.local", "Test1234!"))).EnsureSuccessStatusCode();
        return client;
    }

    private static async Task<T> ReadAsync<T>(HttpResponseMessage response)
    {
        var body = await response.Content.ReadAsStringAsync();
        Assert.True(response.IsSuccessStatusCode, $"{(int)response.StatusCode}: {body}");
        return JsonSerializer.Deserialize<T>(body, TestJson.Options)!;
    }

    private async Task<HttpClient> LoginGuardianAsync(string phone)
    {
        var client = factory.CreateClient();
        var otp = await ReadAsync<GuardianAuth.RequestOtpResponse>(
            await client.PostAsJsonAsync("/api/guardian/otp/request", new GuardianAuth.RequestOtpRequest(phone)));
        (await client.PostAsJsonAsync("/api/guardian/otp/verify", new GuardianAuth.VerifyOtpRequest(phone, otp.DebugCode!))).EnsureSuccessStatusCode();
        return client;
    }

    private async Task<(Guid Id, HttpClient Portal)> AddGuardianAsync(HttpClient admin, Guid studentId, string name, bool primary)
    {
        var phone = $"0544{TestPhones.NextDigits()}";
        var guardian = await ReadAsync<Guardians.GuardianResponse>(
            await admin.PostAsJsonAsync("/api/guardians", new Guardians.CreateRequest(name, "Talep", phone)));
        (await admin.PostAsJsonAsync($"/api/students/{studentId}/guardians",
            new LinkGuardianToStudent.Request(guardian.Id, "anne", primary))).EnsureSuccessStatusCode();
        return (guardian.Id, await LoginGuardianAsync(phone));
    }

    // availability: öğretmen her gün 10:00-13:00 arası uygun.
    private async Task<Family> SeedFamilyAsync(HttpClient admin, string name, bool availability = true)
    {
        var piano = (await ReadAsync<List<Instruments.InstrumentResponse>>(await admin.GetAsync("/api/instruments")))
            .Single(i => i.Code == "PIANO");
        var teacher = (await ReadAsync<Teachers.CreateResponse>(await admin.PostAsJsonAsync("/api/teachers",
            new Teachers.CreateRequest($"Ogretmen{name}", "Talep", [piano.Id], $"talep.{name}@test.local")))).Teacher;
        var student = await ReadAsync<Students.StudentResponse>(await admin.PostAsJsonAsync("/api/students",
            new Students.CreateRequest(name, "Talep", new DateOnly(2014, 1, 1))));
        var guardian = await AddGuardianAsync(admin, student.Id, $"Veli{name}", primary: true);
        var enrollment = await ReadAsync<Enrollments.EnrollmentResponse>(await admin.PostAsJsonAsync(
            $"/api/students/{student.Id}/enrollments", new Enrollments.CreateRequest(teacher.Id, piano.Id, Today.AddDays(-1), CourseKind.Individual)));

        if (availability)
        {
            await using var db = await factory.CreateDbContextAsync();
            foreach (var day in Enum.GetValues<DayOfWeek>())
                db.TeacherAvailabilities.Add(TeacherAvailability.Create(teacher.Id, day, new TimeOnly(10, 0), new TimeOnly(13, 0)));
            await db.SaveChangesAsync();
        }
        return new Family(student.Id, guardian.Id, teacher.Id, piano.Id, enrollment.Id, guardian.Portal);
    }

    private DateOnly Today => DateOnly.FromDateTime(Clock.ToSchoolLocal(Clock.UtcNow).DateTime);
    private DateTimeOffset At(int daysAhead, int hour, int minute = 0) =>
        LessonGenerator.ToUtcInstant(Today.AddDays(daysAhead), new TimeOnly(hour, minute), Clock.SchoolTimeZone);

    // Tek ders: seri kurmadan, tarihini testin belirlediği planlı ders.
    private async Task<Guid> AddLessonAsync(Family family, DateTimeOffset startAt, bool cancelled = false)
    {
        await using var db = await factory.CreateDbContextAsync();
        var lesson = Lesson.CreateMakeup(family.StudentId, family.TeacherId, family.InstrumentId, startAt, startAt.AddMinutes(45), Clock.UtcNow);
        db.Lessons.Add(lesson);
        await db.SaveChangesAsync();
        await db.Lessons.Where(l => l.Id == lesson.Id).ExecuteUpdateAsync(set => set.SetProperty(
            l => l.Status, cancelled ? LessonStatus.Cancelled : LessonStatus.Normal));
        return lesson.Id;
    }

    private async Task<Guid> AddCreditAsync(Family family, int sourceDaysAhead = 1, int validDays = 20)
    {
        var sourceId = await AddLessonAsync(family, At(sourceDaysAhead, 11), cancelled: true);
        await using var db = await factory.CreateDbContextAsync();
        var credit = MakeupCredit.Earn(family.StudentId, sourceId, MakeupCreditEarnedReason.GuardianCancelled24H, Clock.UtcNow, validDays);
        db.MakeupCredits.Add(credit);
        await db.SaveChangesAsync();
        return credit.Id;
    }

    private static Task<HttpResponseMessage> AskCancelAsync(HttpClient portal, Guid lessonId, string? note = null) =>
        portal.PostAsJsonAsync($"/api/guardian/me/lessons/{lessonId}/cancel-request", new GuardianLessonRequests.CreateCancelRequest(note));
    private static Task<HttpResponseMessage> AskMakeupAsync(HttpClient portal, Guid creditId, DateTimeOffset startAt) =>
        portal.PostAsJsonAsync($"/api/guardian/me/makeup-credits/{creditId}/request", new GuardianLessonRequests.CreateMakeupRequest(startAt, null));
    private static Task<HttpResponseMessage> ApproveAsync(HttpClient admin, Guid requestId) =>
        admin.PostAsync($"/api/guardian-lesson-requests/{requestId}/approve", null);
    private static async Task<GuardianLessonRequests.RequestResponse> OwnAsync(HttpClient portal, Guid requestId) =>
        (await ReadAsync<GuardianLessonRequests.ListResponse>(await portal.GetAsync("/api/guardian/me/lesson-requests"))).Requests.Single(r => r.Id == requestId);
    private static async Task<GuardianLessonRequestDecisions.RequestResponse?> PendingAsync(HttpClient admin, Guid requestId) =>
        (await ReadAsync<List<GuardianLessonRequestDecisions.RequestResponse>>(await admin.GetAsync("/api/guardian-lesson-requests"))).SingleOrDefault(r => r.Id == requestId);
    private static async Task<GuardianLessonRequests.SlotsResponse> SlotsAsync(HttpClient portal, Guid creditId) =>
        await ReadAsync<GuardianLessonRequests.SlotsResponse>(await portal.GetAsync($"/api/guardian/me/makeup-credits/{creditId}/slots"));

    [Fact]
    public async Task Cancel_request_changes_nothing_until_approved_and_the_notice_is_measured_from_the_request()
    {
        var admin = await AdminAsync();
        var family = await SeedFamilyAsync(admin, "Iptal");
        var lessonId = await AddLessonAsync(family, At(5, 11));

        var request = await ReadAsync<GuardianLessonRequests.RequestResponse>(await AskCancelAsync(family.Portal, lessonId, "Şehir dışındayız"));
        Assert.True(request.EarnsMakeupCredit);
        Assert.Equal(GuardianLessonRequestStatus.Pending, request.Status);

        await using var db = await factory.CreateDbContextAsync();
        Assert.Equal(LessonStatus.Normal, (await db.Lessons.AsNoTracking().SingleAsync(l => l.Id == lessonId)).Status);
        Assert.False(await db.MakeupCredits.AnyAsync(c => c.SourceLessonId == lessonId));
        var notice = await db.StaffNotifications.AsNoTracking().FirstAsync(n => n.ReferenceId == request.Id);
        Assert.Equal(StaffNotificationType.GuardianLessonRequest, notice.Type);
        Assert.Contains("Şehir dışındayız", notice.Body);

        // Aynı ders için ikinci talep yok; ikinci veli de ilkinin talebini görür.
        Assert.Equal(HttpStatusCode.Conflict, (await AskCancelAsync(family.Portal, lessonId)).StatusCode);
        var second = await AddGuardianAsync(admin, family.StudentId, "IkinciVeli", primary: false);
        Assert.Equal(request.Id, (await OwnAsync(second.Portal, request.Id)).Id);
        Assert.Equal(HttpStatusCode.Conflict, (await AskCancelAsync(second.Portal, lessonId)).StatusCode);

        // Okul geç yanıtladı: talep iki gün önce açılmıştı, derse iki saat kaldı. Hak yine doğar.
        await db.GuardianLessonRequests.Where(r => r.Id == request.Id)
            .ExecuteUpdateAsync(set => set.SetProperty(r => r.CreatedAt, Clock.UtcNow.AddDays(-2)));
        await db.Lessons.Where(l => l.Id == lessonId).ExecuteUpdateAsync(set => set
            .SetProperty(l => l.StartAt, Clock.UtcNow.AddHours(2)).SetProperty(l => l.EndAt, Clock.UtcNow.AddHours(3)));

        (await ApproveAsync(admin, request.Id)).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.Conflict, (await ApproveAsync(admin, request.Id)).StatusCode);

        Assert.Equal(LessonStatus.Cancelled, (await db.Lessons.AsNoTracking().SingleAsync(l => l.Id == lessonId)).Status);
        var credit = await db.MakeupCredits.AsNoTracking().SingleAsync(c => c.SourceLessonId == lessonId);
        Assert.Equal(MakeupCreditEarnedReason.GuardianCancelled24H, credit.EarnedReason);
        var audit = JsonDocument.Parse((await db.AuditLogs.AsNoTracking().SingleAsync(a => a.Action == "lesson.cancelled" && a.EntityId == lessonId)).AfterJson!).RootElement;
        Assert.False(audit.GetProperty("MakeupCreditOverridden").GetBoolean());
        Assert.True(await db.AuditLogs.AnyAsync(a => a.Action == "guardian_lesson_request.approved" && a.EntityId == request.Id));
        Assert.Equal(GuardianLessonRequestStatus.Approved, (await OwnAsync(family.Portal, request.Id)).Status);
        Assert.False(await db.StaffNotifications.AnyAsync(n => n.ReferenceId == request.Id && n.ReadAt == null));
    }

    [Fact]
    public async Task Late_cancel_request_earns_no_credit_and_a_started_or_foreign_lesson_is_refused()
    {
        var admin = await AdminAsync();
        var family = await SeedFamilyAsync(admin, "Gec");
        var lateId = await AddLessonAsync(family, Clock.UtcNow.AddHours(5));
        var late = await ReadAsync<GuardianLessonRequests.RequestResponse>(await AskCancelAsync(family.Portal, lateId));
        Assert.False(late.EarnsMakeupCredit);
        (await ApproveAsync(admin, late.Id)).EnsureSuccessStatusCode();

        await using var db = await factory.CreateDbContextAsync();
        Assert.Equal(LessonStatus.Cancelled, (await db.Lessons.AsNoTracking().SingleAsync(l => l.Id == lateId)).Status);
        Assert.False(await db.MakeupCredits.AnyAsync(c => c.SourceLessonId == lateId));

        var startedId = await AddLessonAsync(family, Clock.UtcNow.AddMinutes(-10));
        Assert.Equal(HttpStatusCode.Conflict, (await AskCancelAsync(family.Portal, startedId)).StatusCode);

        // Başka veli bu öğrencinin dersine, hakkına ya da talebine dokunamaz; veli yönetici ucuna giremez.
        var other = await SeedFamilyAsync(admin, "Baskasi");
        var lessonId = await AddLessonAsync(family, At(4, 11));
        var creditId = await AddCreditAsync(family);
        Assert.Equal(HttpStatusCode.Forbidden, (await AskCancelAsync(other.Portal, lessonId)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await other.Portal.GetAsync($"/api/guardian/me/makeup-credits/{creditId}/slots")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await AskMakeupAsync(other.Portal, creditId, At(3, 10))).StatusCode);
        var own = await ReadAsync<GuardianLessonRequests.RequestResponse>(await AskCancelAsync(family.Portal, lessonId));
        Assert.Equal(HttpStatusCode.Forbidden, (await other.Portal.PostAsync($"/api/guardian/me/lesson-requests/{own.Id}/withdraw", null)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await ApproveAsync(family.Portal, own.Id)).StatusCode);
    }

    [Fact]
    public async Task Withdrawn_and_rejected_requests_leave_the_lesson_and_can_be_asked_again()
    {
        var admin = await AdminAsync();
        var family = await SeedFamilyAsync(admin, "Vazgec");
        var lessonId = await AddLessonAsync(family, At(5, 11));

        var first = await ReadAsync<GuardianLessonRequests.RequestResponse>(await AskCancelAsync(family.Portal, lessonId));
        (await family.Portal.PostAsync($"/api/guardian/me/lesson-requests/{first.Id}/withdraw", null)).EnsureSuccessStatusCode();
        Assert.Null(await PendingAsync(admin, first.Id));
        Assert.Equal(HttpStatusCode.Conflict, (await ApproveAsync(admin, first.Id)).StatusCode);

        var second = await ReadAsync<GuardianLessonRequests.RequestResponse>(await AskCancelAsync(family.Portal, lessonId));
        Assert.Equal("VeliVazgec Talep", (await PendingAsync(admin, second.Id))!.GuardianName);
        (await admin.PostAsJsonAsync($"/api/guardian-lesson-requests/{second.Id}/reject",
            new GuardianLessonRequestDecisions.DecisionRequest("Konser provası var"))).EnsureSuccessStatusCode();
        var rejected = await OwnAsync(family.Portal, second.Id);
        Assert.Equal(GuardianLessonRequestStatus.Rejected, rejected.Status);
        Assert.Equal("Konser provası var", rejected.DecisionNote);

        await using var db = await factory.CreateDbContextAsync();
        Assert.Equal(LessonStatus.Normal, (await db.Lessons.AsNoTracking().SingleAsync(l => l.Id == lessonId)).Status);

        // Eski ret kaydı olan ders de pasife alınırken takvimden kalkabilmeli.
        (await admin.PatchAsJsonAsync($"/api/students/{family.StudentId}",
            new Students.UpdateRequest("Vazgec", "Talep", new DateOnly(2014, 1, 1), StudentStatus.Inactive))).EnsureSuccessStatusCode();
        Assert.False(await db.Lessons.AnyAsync(l => l.Id == lessonId));
        Assert.False(await db.GuardianLessonRequests.AnyAsync(r => r.StudentId == family.StudentId));
    }

    [Fact]
    public async Task School_cancelling_the_lesson_itself_closes_the_pending_request()
    {
        var admin = await AdminAsync();
        var family = await SeedFamilyAsync(admin, "Kapanan");
        var lessonId = await AddLessonAsync(family, At(5, 11));
        var request = await ReadAsync<GuardianLessonRequests.RequestResponse>(await AskCancelAsync(family.Portal, lessonId));

        (await admin.PostAsJsonAsync($"/api/lessons/{lessonId}/cancel",
            new CancelLesson.Request(CancelLesson.CancelledBy.School, null))).EnsureSuccessStatusCode();

        Assert.Equal(GuardianLessonRequestStatus.Closed, (await OwnAsync(family.Portal, request.Id)).Status);
        Assert.Equal(HttpStatusCode.Conflict, (await ApproveAsync(admin, request.Id)).StatusCode);
        await using var db = await factory.CreateDbContextAsync();
        Assert.Equal(1, await db.MakeupCredits.CountAsync(c => c.SourceLessonId == lessonId));
    }

    [Fact]
    public async Task Makeup_slots_skip_busy_hours_and_an_approved_choice_becomes_one_makeup_lesson()
    {
        var admin = await AdminAsync();
        var family = await SeedFamilyAsync(admin, "Telafi");
        var creditId = await AddCreditAsync(family, sourceDaysAhead: 1, validDays: 6);
        await AddLessonAsync(family, At(3, 10));                    // dolu
        await AddLessonAsync(family, At(3, 12), cancelled: true);   // iptal: saat boşaldı
        await using (var seed = await factory.CreateDbContextAsync())
        {
            seed.TeacherTimeOffs.Add(TeacherTimeOff.Create(family.TeacherId, Today.AddDays(4), Today.AddDays(4), null, Clock.UtcNow));
            await seed.SaveChangesAsync();
        }

        var offer = await SlotsAsync(family.Portal, creditId);
        Assert.False(offer.SchoolPlans);
        Assert.Equal(45, offer.DurationMinutes);
        Assert.All(offer.Slots, slot => Assert.InRange(slot, At(2, 10), At(6, 12, 15)));
        Assert.DoesNotContain(At(1, 10), offer.Slots);     // kaynak dersin günü
        Assert.DoesNotContain(At(3, 10, 30), offer.Slots); // öğretmenin dersi
        Assert.Contains(At(3, 10, 45), offer.Slots);
        Assert.Contains(At(3, 12), offer.Slots);
        Assert.DoesNotContain(At(4, 10), offer.Slots);     // izin
        Assert.DoesNotContain(At(3, 12, 30), offer.Slots); // 13:00'ü aşar

        Assert.Equal(HttpStatusCode.Conflict, (await AskMakeupAsync(family.Portal, creditId, At(3, 18))).StatusCode);
        var request = await ReadAsync<GuardianLessonRequests.RequestResponse>(await AskMakeupAsync(family.Portal, creditId, At(3, 12)));
        Assert.Equal(HttpStatusCode.Conflict, (await AskMakeupAsync(family.Portal, creditId, At(5, 12))).StatusCode);
        Assert.Null(request.EarnsMakeupCredit);

        var approvals = await Task.WhenAll(ApproveAsync(admin, request.Id), ApproveAsync(admin, request.Id));
        Assert.Equal([HttpStatusCode.OK, HttpStatusCode.Conflict], approvals.Select(r => r.StatusCode).Order());

        await using var db = await factory.CreateDbContextAsync();
        var makeup = await db.Lessons.AsNoTracking().SingleAsync(l => l.StudentId == family.StudentId && l.Status == LessonStatus.Makeup);
        Assert.Equal(At(3, 12), makeup.StartAt);
        var credit = await db.MakeupCredits.AsNoTracking().SingleAsync(c => c.Id == creditId);
        Assert.Equal(makeup.Id, credit.UsedLessonId);
        // Telafi dersi portaldan iptal istenemez: 24 saat kuralı olmadan hak geri dönerdi.
        Assert.Equal(HttpStatusCode.Conflict, (await AskCancelAsync(family.Portal, makeup.Id)).StatusCode);
    }

    [Fact]
    public async Task A_slot_taken_before_the_decision_is_refused_and_the_request_stays_pending()
    {
        var admin = await AdminAsync();
        var family = await SeedFamilyAsync(admin, "Dolan");
        var creditId = await AddCreditAsync(family);
        var request = await ReadAsync<GuardianLessonRequests.RequestResponse>(await AskMakeupAsync(family.Portal, creditId, At(3, 11)));
        await AddLessonAsync(family, At(3, 11));

        Assert.Equal("Bu saat doldu.", (await PendingAsync(admin, request.Id))!.Problem);
        Assert.Equal(HttpStatusCode.Conflict, (await ApproveAsync(admin, request.Id)).StatusCode);
        Assert.Equal(GuardianLessonRequestStatus.Pending, (await OwnAsync(family.Portal, request.Id)).Status);

        // Okul telafiyi kendisi başka saate planlarsa talep kapanır.
        (await admin.PostAsJsonAsync($"/api/makeup-credits/{creditId}/use",
            new MakeupCredits.UseRequest(family.TeacherId, family.InstrumentId, At(5, 11), 45))).EnsureSuccessStatusCode();
        Assert.Equal(GuardianLessonRequestStatus.Closed, (await OwnAsync(family.Portal, request.Id)).Status);
    }

    [Fact]
    public async Task Without_teacher_hours_the_portal_leaves_the_makeup_to_the_school()
    {
        var admin = await AdminAsync();
        var family = await SeedFamilyAsync(admin, "Saatsiz", availability: false);
        var creditId = await AddCreditAsync(family);

        var offer = await SlotsAsync(family.Portal, creditId);
        Assert.True(offer.SchoolPlans);
        Assert.Empty(offer.Slots);
        Assert.Equal(HttpStatusCode.Conflict, (await AskMakeupAsync(family.Portal, creditId, At(3, 11))).StatusCode);
    }

    // Talep o saate aitti: ders başka yoldan taşınırsa eski satırda "ders planlı" diye asılı kalmamalı.
    [Fact]
    public async Task Moving_swapping_or_completing_the_lesson_closes_the_pending_cancel_request()
    {
        var admin = await AdminAsync();
        var family = await SeedFamilyAsync(admin, "Tasinan");
        async Task<(Guid LessonId, Guid RequestId)> AskAsync(int daysAhead)
        {
            var id = await AddLessonAsync(family, At(daysAhead, 11));
            return (id, (await ReadAsync<GuardianLessonRequests.RequestResponse>(await AskCancelAsync(family.Portal, id))).Id);
        }

        var moved = await AskAsync(8);
        (await admin.PatchAsJsonAsync($"/api/lessons/{moved.LessonId}",
            new UpdateLesson.Request(family.StudentId, family.TeacherId, At(8, 12), 45, LessonStatus.Normal))).EnsureSuccessStatusCode();

        var rescheduled = await AskAsync(15);
        var change = await ReadAsync<ChangeRequests.ChangeRequestResponse>(await admin.PostAsJsonAsync(
            $"/api/lessons/{rescheduled.LessonId}/change-requests", new ChangeRequests.CreateRequest(null, At(15, 12), At(15, 12, 45))));
        (await admin.PostAsync($"/api/change-requests/{change.Id}/approve", null)).EnsureSuccessStatusCode();

        var swapped = await AskAsync(22);
        var partnerId = await AddLessonAsync(family, At(23, 12));
        (await admin.PostAsJsonAsync($"/api/lessons/{swapped.LessonId}/swap",
            new SwapLessons.Request(partnerId, SwapLessons.SwapScope.Once))).EnsureSuccessStatusCode();

        var completed = await AskAsync(29);
        await using var db = await factory.CreateDbContextAsync();
        await db.Lessons.Where(l => l.Id == completed.LessonId).ExecuteUpdateAsync(set => set
            .SetProperty(l => l.StartAt, Clock.UtcNow.AddHours(-1)).SetProperty(l => l.EndAt, Clock.UtcNow.AddMinutes(-15)));
        (await admin.PostAsJsonAsync($"/api/lessons/{completed.LessonId}/attendance",
            new Abdera.Api.Modules.Attendance.Features.MarkAttendance.MarkRequest(
                Abdera.Api.Modules.Attendance.Domain.AttendanceStatus.Present, null))).EnsureSuccessStatusCode();

        foreach (var requestId in new[] { moved.RequestId, rescheduled.RequestId, swapped.RequestId, completed.RequestId })
        {
            Assert.Equal(GuardianLessonRequestStatus.Closed, (await OwnAsync(family.Portal, requestId)).Status);
            Assert.False(await db.StaffNotifications.AnyAsync(n => n.ReferenceId == requestId && n.ReadAt == null));
        }
    }

    [Fact]
    public async Task Rescheduling_the_weekly_programme_leaves_no_request_or_unread_bell_behind()
    {
        var admin = await AdminAsync();
        var family = await SeedFamilyAsync(admin, "Program");
        var day = Today.AddDays(3);
        var created = await ReadAsync<LessonSeriesFeatures.CreateResponse>(await admin.PostAsJsonAsync("/api/lesson-series",
            new LessonSeriesFeatures.CreateRequest(family.EnrollmentId, day.DayOfWeek, new TimeOnly(11, 0), 45, Today, null)));
        await using var db = await factory.CreateDbContextAsync();
        var lessonId = (await db.Lessons.AsNoTracking().Where(l => l.LessonSeriesId == created.Series.Id).OrderBy(l => l.StartAt).FirstAsync()).Id;
        var request = await ReadAsync<GuardianLessonRequests.RequestResponse>(await AskCancelAsync(family.Portal, lessonId));

        (await admin.PostAsJsonAsync($"/api/lesson-series/{created.Series.Id}/reschedule",
            new LessonSeriesFeatures.RescheduleRequest(day.DayOfWeek, new TimeOnly(12, 0), 45, null))).EnsureSuccessStatusCode();

        Assert.Null(await PendingAsync(admin, request.Id));
        Assert.False(await db.StaffNotifications.AnyAsync(n => n.ReferenceId == request.Id && n.ReadAt == null));
    }

    [Fact]
    public async Task Revoking_the_credit_closes_the_pending_makeup_request_and_frees_its_slot()
    {
        var admin = await AdminAsync();
        var family = await SeedFamilyAsync(admin, "GeriAlinan");
        await using var db = await factory.CreateDbContextAsync();

        // Haftalık ders portaldan iptal edilir, hakkına saat istenir, sonra okul iptali geri alır.
        var series = await ReadAsync<LessonSeriesFeatures.CreateResponse>(await admin.PostAsJsonAsync("/api/lesson-series",
            new LessonSeriesFeatures.CreateRequest(family.EnrollmentId, Today.AddDays(3).DayOfWeek, new TimeOnly(11, 0), 45, Today, null)));
        var sourceId = await db.Lessons.Where(l => l.LessonSeriesId == series.Series.Id).OrderBy(l => l.StartAt).Select(l => l.Id).FirstAsync();
        var cancel = await ReadAsync<GuardianLessonRequests.RequestResponse>(await AskCancelAsync(family.Portal, sourceId));
        (await ApproveAsync(admin, cancel.Id)).EnsureSuccessStatusCode();
        var creditId = await db.MakeupCredits.Where(c => c.SourceLessonId == sourceId).Select(c => c.Id).SingleAsync();
        var first = await ReadAsync<GuardianLessonRequests.RequestResponse>(await AskMakeupAsync(family.Portal, creditId, At(4, 11)));
        (await admin.PostAsJsonAsync($"/api/lessons/{sourceId}/restore", new RestoreLesson.Request())).EnsureSuccessStatusCode();
        Assert.Equal(GuardianLessonRequestStatus.Closed, (await OwnAsync(family.Portal, first.Id)).Status);

        // Mazeretli yoklama düzeltilir.
        var attendedId = await AddLessonAsync(family, Clock.UtcNow.AddHours(-2));
        Task<HttpResponseMessage> MarkAsync(Abdera.Api.Modules.Attendance.Domain.AttendanceStatus status) => admin.PostAsJsonAsync(
            $"/api/lessons/{attendedId}/attendance", new Abdera.Api.Modules.Attendance.Features.MarkAttendance.MarkRequest(status, null));
        (await MarkAsync(Abdera.Api.Modules.Attendance.Domain.AttendanceStatus.Excused)).EnsureSuccessStatusCode();
        var excusedCreditId = await db.MakeupCredits.Where(c => c.SourceLessonId == attendedId).Select(c => c.Id).SingleAsync();
        // Kapanan talebin tuttuğu saat yeniden sunulur.
        Assert.Contains(At(4, 11), (await SlotsAsync(family.Portal, excusedCreditId)).Slots);
        var second = await ReadAsync<GuardianLessonRequests.RequestResponse>(await AskMakeupAsync(family.Portal, excusedCreditId, At(4, 11)));
        (await MarkAsync(Abdera.Api.Modules.Attendance.Domain.AttendanceStatus.Present)).EnsureSuccessStatusCode();
        Assert.Equal(GuardianLessonRequestStatus.Closed, (await OwnAsync(family.Portal, second.Id)).Status);
    }
}
