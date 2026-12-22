using System.Net;
using System.Net.Http.Json;
using Abdera.Api.Modules.Auth.Features;
using Abdera.Api.Modules.Billing.Domain;
using Abdera.Api.Modules.Billing.Features;
using Abdera.Api.Modules.Messaging.Domain;
using Abdera.Api.Modules.People.Features;
using Abdera.Api.Modules.Scheduling.Domain;
using Abdera.Api.Modules.Scheduling.Features;
using Abdera.Api.Shared;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Abdera.Tests.Integration;

// docs/10-decisions.md AZ: iptal edilen ders kendi gününe geri konur; iptalin doğurduğu telafi
// hakkı geri alınır.
public class RestoreLessonFlowTests : IClassFixture<AbderaWebApplicationFactory>
{
    private readonly AbderaWebApplicationFactory _factory;

    public RestoreLessonFlowTests(AbderaWebApplicationFactory factory)
    {
        _factory = factory;
    }

    private IClock Clock => _factory.Services.GetRequiredService<IClock>();

    private async Task<HttpClient> LoginAsync(string email, string password)
    {
        var client = _factory.CreateClient();
        (await client.PostAsJsonAsync("/api/auth/login", new Login.Request(email, password))).EnsureSuccessStatusCode();
        return client;
    }

    private Task<HttpClient> AdminAsync() => LoginAsync("admin@test.local", "Test1234!");

    private static async Task<T> ReadAsync<T>(HttpResponseMessage response)
    {
        var body = await response.Content.ReadAsStringAsync();
        Assert.True(response.IsSuccessStatusCode, $"Beklenmeyen durum: {(int)response.StatusCode}, gövde: {body}");
        return System.Text.Json.JsonSerializer.Deserialize<T>(body, TestJson.Options)!;
    }

    private sealed record Seeded(Guid LessonId, Guid StudentId, Guid TeacherId, Guid PianoId, string TeacherEmail, string TeacherPassword);

    // Ders bugünden `dayOffset` gün sonrasının (okul saati) `at` saatine sabitlenir: üretilen
    // dersin günü koşunun gününe göre değişmesin.
    private async Task<Seeded> SeedAsync(HttpClient admin, string suffix, int dayOffset, TimeOnly at)
    {
        var piano = (await ReadAsync<List<Instruments.InstrumentResponse>>(await admin.GetAsync("/api/instruments")))
            .Single(instrument => instrument.Code == "PIANO");
        var email = $"geri-{suffix}@test.local";
        var teacher = await ReadAsync<Teachers.CreateResponse>(await admin.PostAsJsonAsync("/api/teachers",
            new Teachers.CreateRequest($"Hoca{suffix}", "Soyad", [piano.Id], email)));
        var student = await ReadAsync<Students.StudentResponse>(await admin.PostAsJsonAsync("/api/students",
            new Students.CreateRequest($"Kayıt{suffix}", "Soyad", new DateOnly(2014, 1, 1))));
        var phone = $"0555{TestPhones.NextDigits()}";
        var guardian = await ReadAsync<Guardians.GuardianResponse>(await admin.PostAsJsonAsync("/api/guardians",
            new Guardians.CreateRequest($"Veli{suffix}", "Soyad", phone)));
        (await admin.PostAsJsonAsync($"/api/students/{student.Id}/guardians",
            new LinkGuardianToStudent.Request(guardian.Id, "anne", true))).EnsureSuccessStatusCode();
        (await admin.PatchAsJsonAsync($"/api/guardians/{guardian.Id}",
            new Guardians.UpdateRequest(guardian.FirstName, guardian.LastName, phone, NotificationConsent: true))).EnsureSuccessStatusCode();
        var enrollment = await ReadAsync<Enrollments.EnrollmentResponse>(await admin.PostAsJsonAsync(
            $"/api/students/{student.Id}/enrollments",
            new Enrollments.CreateRequest(teacher.Teacher.Id, piano.Id, new DateOnly(2026, 8, 1))));
        var firstDay = Today().AddDays(1);
        (await admin.PostAsJsonAsync("/api/lesson-series", new LessonSeriesFeatures.CreateRequest(
            enrollment.Id, firstDay.DayOfWeek, new TimeOnly(9, 0), 45, firstDay, null))).EnsureSuccessStatusCode();

        await using var db = await _factory.CreateDbContextAsync();
        var lessonId = await db.Lessons.Where(lesson => lesson.StudentId == student.Id)
            .OrderBy(lesson => lesson.StartAt).Select(lesson => lesson.Id).FirstAsync();
        var startAt = At(dayOffset, at);
        await db.Lessons.Where(lesson => lesson.Id == lessonId).ExecuteUpdateAsync(set => set
            .SetProperty(lesson => lesson.StartAt, startAt)
            .SetProperty(lesson => lesson.EndAt, startAt.AddMinutes(45)));
        return new Seeded(lessonId, student.Id, teacher.Teacher.Id, piano.Id, email, teacher.TemporaryPassword!);
    }

    private DateOnly Today() => DateOnly.FromDateTime(Clock.ToSchoolLocal(Clock.UtcNow).Date);

    private DateTimeOffset At(int dayOffset, TimeOnly time) =>
        LessonGenerator.ToUtcInstant(Today().AddDays(dayOffset), time, Clock.SchoolTimeZone);

    private static Task<HttpResponseMessage> CancelAsync(HttpClient client, Guid lessonId) =>
        client.PostAsJsonAsync($"/api/lessons/{lessonId}/cancel",
            new CancelLesson.Request(CancelLesson.CancelledBy.Guardian, "Gelemiyoruz", GrantMakeupCredit: true));

    private static Task<HttpResponseMessage> RestoreAsync(HttpClient client, Guid lessonId, DateTimeOffset? startAt = null) =>
        client.PostAsJsonAsync($"/api/lessons/{lessonId}/restore", new RestoreLesson.Request(startAt));

    // Sahadaki olay: "iptal et + telafi" denmiş ders, veli arayınca aynı saatine döner.
    [Fact]
    public async Task Restoring_puts_the_lesson_back_and_withdraws_the_makeup_credit()
    {
        var admin = await AdminAsync();
        var seeded = await SeedAsync(admin, "ana", 4, new TimeOnly(15, 0));
        var teacher = await LoginAsync(seeded.TeacherEmail, seeded.TeacherPassword);
        (await CancelAsync(teacher, seeded.LessonId)).EnsureSuccessStatusCode();

        var result = await ReadAsync<RestoreLesson.Response>(await RestoreAsync(teacher, seeded.LessonId));

        Assert.Equal(seeded.LessonId, result.LessonId);
        Assert.True(result.MakeupCreditRevoked);
        await using var db = await _factory.CreateDbContextAsync();
        var lesson = await db.Lessons.AsNoTracking().SingleAsync(item => item.Id == seeded.LessonId);
        Assert.Equal(LessonStatus.Normal, lesson.Status);
        Assert.Equal(At(4, new TimeOnly(15, 0)), lesson.StartAt);
        Assert.Equal(MakeupCreditStatus.Revoked,
            (await db.MakeupCredits.AsNoTracking().SingleAsync(credit => credit.SourceLessonId == seeded.LessonId)).Status);
        var reminder = await db.NotificationJobs.AsNoTracking().SingleAsync(job =>
            job.Type == NotificationJobType.LessonReminder && job.ReferenceId == seeded.LessonId);
        Assert.Equal(NotificationJobStatus.Pending, reminder.Status);
        Assert.True(reminder.ScheduledAt < lesson.StartAt && reminder.ScheduledAt > lesson.StartAt.AddDays(-1));
        Assert.True(await db.StaffNotifications.AnyAsync(row =>
            row.Type == StaffNotificationType.LessonRestored && row.ReferenceId == seeded.LessonId));
        Assert.True(await db.AuditLogs.AnyAsync(row => row.Action == "lesson.restored" && row.EntityId == seeded.LessonId));

        // İkinci dokunuş: ders artık iptal değil.
        Assert.Equal(HttpStatusCode.Conflict, (await RestoreAsync(teacher, seeded.LessonId)).StatusCode);
    }

    // Veli fikrini bir kez daha değiştirirse: yeni iptal yeni hak doğurur ve bildirim yeniden düşer
    // (UNIQUE anahtar yüzünden sessizce yutulmaz).
    [Fact]
    public async Task Cancelling_again_after_a_restore_earns_a_new_credit_and_notifies_again()
    {
        var admin = await AdminAsync();
        var seeded = await SeedAsync(admin, "tekrar", 4, new TimeOnly(15, 0));
        (await CancelAsync(admin, seeded.LessonId)).EnsureSuccessStatusCode();
        await using (var db = await _factory.CreateDbContextAsync())
        {
            await db.StaffNotifications.Where(row => row.ReferenceId == seeded.LessonId)
                .ExecuteUpdateAsync(set => set.SetProperty(row => row.ReadAt, DateTimeOffset.UtcNow));
        }
        (await RestoreAsync(admin, seeded.LessonId)).EnsureSuccessStatusCode();

        var again = await ReadAsync<CancelLesson.Response>(await CancelAsync(admin, seeded.LessonId));

        Assert.True(again.MakeupCreditEarned);
        await using var check = await _factory.CreateDbContextAsync();
        Assert.Equal(1, await check.MakeupCredits.CountAsync(credit =>
            credit.SourceLessonId == seeded.LessonId && credit.Status == MakeupCreditStatus.Available));
        var notice = await check.StaffNotifications.AsNoTracking().SingleAsync(row =>
            row.ReferenceId == seeded.LessonId && row.Type == StaffNotificationType.LessonCancelled);
        Assert.Null(notice.ReadAt);
        Assert.False(await check.NotificationJobs.AnyAsync(job =>
            job.ReferenceId == seeded.LessonId && job.Status == NotificationJobStatus.Pending));
    }

    [Fact]
    public async Task The_lesson_can_return_at_another_time_of_the_same_day_but_not_on_another_day()
    {
        var admin = await AdminAsync();
        var seeded = await SeedAsync(admin, "saat", 4, new TimeOnly(15, 0));
        (await CancelAsync(admin, seeded.LessonId)).EnsureSuccessStatusCode();

        Assert.Equal(HttpStatusCode.BadRequest,
            (await RestoreAsync(admin, seeded.LessonId, At(5, new TimeOnly(15, 0)))).StatusCode);

        var later = At(4, new TimeOnly(16, 30));
        var result = await ReadAsync<RestoreLesson.Response>(await RestoreAsync(admin, seeded.LessonId, later));

        Assert.NotEqual(seeded.LessonId, result.LessonId);
        await using var db = await _factory.CreateDbContextAsync();
        var active = await db.Lessons.AsNoTracking().SingleAsync(item => item.Id == result.LessonId);
        Assert.Equal(later, active.StartAt);
        Assert.Equal(later.AddMinutes(45), active.EndAt);
        Assert.Equal(LessonStatus.Normal, active.Status);
        Assert.Equal(LessonStatus.Rescheduled,
            (await db.Lessons.AsNoTracking().SingleAsync(item => item.Id == seeded.LessonId)).Status);
        Assert.False(await db.MakeupCredits.AnyAsync(credit =>
            credit.StudentId == seeded.StudentId && credit.Status == MakeupCreditStatus.Available));
    }

    [Fact]
    public async Task A_filled_slot_is_refused_and_nothing_changes()
    {
        var admin = await AdminAsync();
        var seeded = await SeedAsync(admin, "dolu", 4, new TimeOnly(15, 0));
        (await CancelAsync(admin, seeded.LessonId)).EnsureSuccessStatusCode();
        await using var db = await _factory.CreateDbContextAsync();
        // Aynı öğretmenin başka bir dersi boşalan saate alınmış.
        var otherId = await db.Lessons.Where(item => item.StudentId == seeded.StudentId && item.Id != seeded.LessonId)
            .OrderBy(item => item.StartAt).Select(item => item.Id).FirstAsync();
        var overlap = At(4, new TimeOnly(15, 30));
        await db.Lessons.Where(item => item.Id == otherId).ExecuteUpdateAsync(set => set
            .SetProperty(item => item.StartAt, overlap).SetProperty(item => item.EndAt, overlap.AddMinutes(45)));

        Assert.Equal(HttpStatusCode.Conflict, (await RestoreAsync(admin, seeded.LessonId)).StatusCode);

        Assert.Equal(LessonStatus.Cancelled,
            (await db.Lessons.AsNoTracking().SingleAsync(item => item.Id == seeded.LessonId)).Status);
        Assert.Equal(MakeupCreditStatus.Available,
            (await db.MakeupCredits.AsNoTracking().SingleAsync(credit => credit.SourceLessonId == seeded.LessonId)).Status);
    }

    // Hak telafiye harcanmışsa önce telafi kaldırılır; kaldırılan telafi dersi ise ders olarak geri konmaz.
    [Fact]
    public async Task A_used_credit_blocks_the_restore_until_the_makeup_is_withdrawn()
    {
        var admin = await AdminAsync();
        var seeded = await SeedAsync(admin, "harcandi", 4, new TimeOnly(15, 0));
        (await CancelAsync(admin, seeded.LessonId)).EnsureSuccessStatusCode();
        await using var db = await _factory.CreateDbContextAsync();
        var creditId = await db.MakeupCredits.Where(credit => credit.SourceLessonId == seeded.LessonId).Select(credit => credit.Id).SingleAsync();
        (await admin.PostAsJsonAsync($"/api/makeup-credits/{creditId}/use",
            new MakeupCredits.UseRequest(seeded.TeacherId, seeded.PianoId, At(6, new TimeOnly(11, 0)), 45))).EnsureSuccessStatusCode();

        Assert.Equal(HttpStatusCode.Conflict, (await RestoreAsync(admin, seeded.LessonId)).StatusCode);

        var makeupId = (await db.MakeupCredits.AsNoTracking().SingleAsync(credit => credit.Id == creditId)).UsedLessonId!.Value;
        (await CancelAsync(admin, makeupId)).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.Conflict, (await RestoreAsync(admin, makeupId)).StatusCode);
        var result = await ReadAsync<RestoreLesson.Response>(await RestoreAsync(admin, seeded.LessonId));
        Assert.True(result.MakeupCreditRevoked);
    }

    [Fact]
    public async Task A_teacher_restores_only_their_own_lessons_from_today_on()
    {
        var admin = await AdminAsync();
        var own = await SeedAsync(admin, "kendi", 4, new TimeOnly(15, 0));
        var foreign = await SeedAsync(admin, "baska", 4, new TimeOnly(15, 0));
        (await CancelAsync(admin, own.LessonId)).EnsureSuccessStatusCode();
        (await CancelAsync(admin, foreign.LessonId)).EnsureSuccessStatusCode();
        var teacher = await LoginAsync(own.TeacherEmail, own.TeacherPassword);

        Assert.Equal(HttpStatusCode.Forbidden, (await RestoreAsync(teacher, foreign.LessonId)).StatusCode);

        async Task MoveAsync(int dayOffset)
        {
            await using var db = await _factory.CreateDbContextAsync();
            var startAt = At(dayOffset, new TimeOnly(0, 5));
            await db.Lessons.Where(item => item.Id == own.LessonId).ExecuteUpdateAsync(set => set
                .SetProperty(item => item.StartAt, startAt).SetProperty(item => item.EndAt, startAt.AddMinutes(45)));
        }

        // Dün: öğretmene kapalı, yöneticiye açık.
        await MoveAsync(-1);
        Assert.Equal(HttpStatusCode.Forbidden, (await RestoreAsync(teacher, own.LessonId)).StatusCode);
        (await RestoreAsync(admin, own.LessonId)).EnsureSuccessStatusCode();

        // Bugün, saati geçmiş: öğrenci geç kaldı ama ders yapıldı.
        await using (var db = await _factory.CreateDbContextAsync())
        {
            await db.Lessons.Where(item => item.Id == own.LessonId)
                .ExecuteUpdateAsync(set => set.SetProperty(item => item.Status, LessonStatus.Cancelled));
        }
        await MoveAsync(0);
        (await RestoreAsync(teacher, own.LessonId)).EnsureSuccessStatusCode();
    }

    [Fact]
    public async Task An_inactive_student_does_not_get_a_lesson_back()
    {
        var admin = await AdminAsync();
        var seeded = await SeedAsync(admin, "pasif", 4, new TimeOnly(15, 0));
        (await CancelAsync(admin, seeded.LessonId)).EnsureSuccessStatusCode();
        await using var db = await _factory.CreateDbContextAsync();
        await db.Students.Where(student => student.Id == seeded.StudentId).ExecuteUpdateAsync(set =>
            set.SetProperty(student => student.Status, Abdera.Api.Modules.People.Domain.StudentStatus.Inactive));

        Assert.Equal(HttpStatusCode.Conflict, (await RestoreAsync(admin, seeded.LessonId)).StatusCode);
    }
}
