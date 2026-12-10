using System.Net;
using System.Net.Http.Json;
using Abdera.Api.Modules.Attendance.Domain;
using Abdera.Api.Modules.Attendance.Features;
using Abdera.Api.Modules.Attendance.Infrastructure;
using Abdera.Api.Modules.Auth.Domain;
using Abdera.Api.Modules.Auth.Features;
using Abdera.Api.Modules.Messaging.Domain;
using Abdera.Api.Modules.Messaging.Features;
using Abdera.Api.Modules.People.Domain;
using Abdera.Api.Modules.People.Features;
using Abdera.Api.Modules.Scheduling.Domain;
using Abdera.Api.Modules.Scheduling.Features;
using Abdera.Api.Shared;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Abdera.Tests.Integration;

// docs/10-decisions.md AN - kullanıcı isteği: "öğretmenlere ve yöneticiye wp bildirimleri
// göndermeliyiz. mesela ders saati değişti, öğrenci yoklamaları yapılmadı. hatta yoklama
// mesajında Geldi Gelmedi butonları hazır olsun öğretmen işaretleyince sisteme işlesin ...
// hangi bildirimleri almak istiyorsa bunu bildirimlerim sayfasında yönetebilmeli."
public class StaffWhatsAppFlowTests : IClassFixture<AbderaWebApplicationFactory>
{
    private readonly AbderaWebApplicationFactory _factory;

    public StaffWhatsAppFlowTests(AbderaWebApplicationFactory factory)
    {
        _factory = factory;
    }

    private record Seeded(Guid TeacherId, string TeacherEmail, string TeacherPassword, string TeacherPhone, List<Guid> LessonIds);

    private async Task<HttpClient> LoginAsync(string email, string password)
    {
        var client = _factory.CreateClient();
        (await client.PostAsJsonAsync("/api/auth/login", new Login.Request(email, password))).EnsureSuccessStatusCode();
        return client;
    }

    // Giriş hesaplı ve künyesinde numarası olan öğretmen + öğrenci + haftalık seri.
    private async Task<Seeded> SeedAsync(HttpClient admin, string suffix, string teacherPhone)
    {
        var instruments = await admin.GetFromJsonAsync<List<Instruments.InstrumentResponse>>("/api/instruments", TestJson.Options);
        var piano = instruments!.Single(i => i.Code == "PIANO");

        var email = $"staff-wa-{suffix}@test.local";
        var teacher = (await (await admin.PostAsJsonAsync("/api/teachers",
                new Teachers.CreateRequest($"Öğretmen{suffix}", "Soyad", [piano.Id], email)))
            .Content.ReadFromJsonAsync<Teachers.CreateResponse>(TestJson.Options))!;
        (await admin.PatchAsJsonAsync($"/api/teachers/{teacher.Teacher.Id}", new Teachers.UpdateRequest(
            teacher.Teacher.FirstName, teacher.Teacher.LastName, TeacherStatus.Active, [piano.Id], teacherPhone))).EnsureSuccessStatusCode();

        var student = (await (await admin.PostAsJsonAsync("/api/students",
                new Students.CreateRequest($"Öğrenci{suffix}", "Soyad", new DateOnly(2014, 1, 1))))
            .Content.ReadFromJsonAsync<Students.StudentResponse>(TestJson.Options))!;
        var enrollment = (await (await admin.PostAsJsonAsync($"/api/students/{student.Id}/enrollments",
                new Enrollments.CreateRequest(teacher.Teacher.Id, piano.Id, new DateOnly(2026, 8, 1))))
            .Content.ReadFromJsonAsync<Enrollments.EnrollmentResponse>(TestJson.Options))!;
        Assert.Equal(HttpStatusCode.Created, (await admin.PostAsJsonAsync("/api/lesson-series", new LessonSeriesFeatures.CreateRequest(
            enrollment.Id, DayOfWeek.Tuesday, new TimeOnly(15, 0), 45, DateOnly.FromDateTime(DateTime.UtcNow), null))).StatusCode);

        await using var db = await _factory.CreateDbContextAsync();
        var lessonIds = await db.Lessons.Where(l => l.TeacherId == teacher.Teacher.Id)
            .OrderBy(l => l.StartAt).Select(l => l.Id).Take(3).ToListAsync();
        return new Seeded(teacher.Teacher.Id, email, teacher.TemporaryPassword!, PhoneNumberNormalizer.Normalize(teacherPhone), lessonIds);
    }

    private async Task MoveAsync(Guid lessonId, DateTimeOffset startAt)
    {
        await using var db = await _factory.CreateDbContextAsync();
        await db.Lessons.Where(l => l.Id == lessonId).ExecuteUpdateAsync(set => set
            .SetProperty(l => l.StartAt, startAt)
            .SetProperty(l => l.EndAt, startAt.AddMinutes(45)));
    }

    private async Task RunAttendanceJobAsync()
    {
        using var scope = _factory.Services.CreateScope();
        await AttendanceReminderJob.RunAsync(
            scope.ServiceProvider.GetRequiredService<AbderaDbContext>(),
            scope.ServiceProvider.GetRequiredService<IClock>(),
            scope.ServiceProvider.GetRequiredService<IStaffNotifier>());
    }

    // Yöneticinin taşıdığı ders: öğretmenin zili + künyedeki numarasına WhatsApp. Öğretmen
    // Bildirimlerim'den kapatınca bir sonraki taşımada WhatsApp açılmaz ama zil yine düşer.
    [Fact]
    public async Task Lesson_move_reaches_the_teacher_on_whatsapp_until_the_teacher_turns_it_off()
    {
        var admin = await LoginAsync("admin@test.local", "Test1234!");
        var seeded = await SeedAsync(admin, "move", "0532 111 22 33");
        using var teacher = await LoginAsync(seeded.TeacherEmail, seeded.TeacherPassword);

        async Task<Guid> MoveViaChangeRequestAsync(Guid lessonId)
        {
            await using var db = await _factory.CreateDbContextAsync();
            var lesson = await db.Lessons.AsNoTracking().SingleAsync(l => l.Id == lessonId);
            var proposed = lesson.StartAt.AddDays(1);
            var created = (await (await admin.PostAsJsonAsync($"/api/lessons/{lessonId}/change-requests",
                    new ChangeRequests.CreateRequest(null, proposed, proposed.AddMinutes(45))))
                .Content.ReadFromJsonAsync<ChangeRequests.ChangeRequestResponse>(TestJson.Options))!;
            var approve = await admin.PostAsync($"/api/change-requests/{created.Id}/approve", null);
            Assert.Equal(HttpStatusCode.OK, approve.StatusCode);
            var notification = await db.StaffNotifications.AsNoTracking()
                .Where(n => n.Type == StaffNotificationType.LessonMoved)
                .Join(db.Teachers.Where(t => t.Id == seeded.TeacherId), n => n.UserId, t => t.UserId, (n, t) => n)
                .OrderByDescending(n => n.CreatedAt)
                .FirstAsync();
            return notification.Id;
        }

        var firstNotificationId = await MoveViaChangeRequestAsync(seeded.LessonIds[0]);
        NotificationJob sent;
        await using (var db = await _factory.CreateDbContextAsync())
        {
            sent = await WaitForFinalAsync(db, firstNotificationId);
        }
        Assert.True(sent.Status == NotificationJobStatus.Sent, sent.LastError);
        Assert.Equal(NotificationJobType.StaffLessonChange, sent.Type);
        Assert.Equal(seeded.TeacherPhone, sent.RecipientPhoneNumber);
        Assert.Equal(StaffNotificationJobs.ReferenceType, sent.ReferenceType);

        // Öğretmen numarasını kendisi yazamaz (künyede, yönetici girer - AK2).
        Assert.Equal(HttpStatusCode.Forbidden, (await teacher.PutAsJsonAsync("/api/me/notification-preferences",
            new MyNotificationPreferences.UpdateRequest("0532 999 88 77", null))).StatusCode);

        var preferences = await teacher.GetFromJsonAsync<MyNotificationPreferences.PreferencesResponse>(
            "/api/me/notification-preferences", TestJson.Options);
        Assert.Equal(seeded.TeacherPhone, preferences!.PhoneNumber);
        Assert.False(preferences.PhoneEditable);
        Assert.All(preferences.Topics, topic => Assert.True(topic.WhatsApp));
        Assert.Contains(preferences.Topics, topic => topic.Topic == StaffAlertTopic.GuardianRsvp);

        var off = await teacher.PutAsJsonAsync("/api/me/notification-preferences", new MyNotificationPreferences.UpdateRequest(
            null, [new MyNotificationPreferences.TopicUpdate(StaffAlertTopic.LessonChanges, WhatsApp: false, Email: true)]));
        Assert.Equal(HttpStatusCode.OK, off.StatusCode);
        var updated = (await off.Content.ReadFromJsonAsync<MyNotificationPreferences.PreferencesResponse>(TestJson.Options))!;
        Assert.False(updated.Topics.Single(t => t.Topic == StaffAlertTopic.LessonChanges).WhatsApp);

        var secondNotificationId = await MoveViaChangeRequestAsync(seeded.LessonIds[1]);
        Assert.NotEqual(firstNotificationId, secondNotificationId);
        await using (var db = await _factory.CreateDbContextAsync())
        {
            Assert.False(await db.NotificationJobs.AnyAsync(j => j.ReferenceId == secondNotificationId));
            Assert.True(await db.AuditLogs.AnyAsync(a => a.Action == "staff.notification_preferences_updated"));
        }
    }

    // Yeni biten dersin yoklaması girilmemişse öğretmene Geldi/Gelmedi butonlu soru kuyruğa girer;
    // butona basınca yoklama işlenir, zildeki soru kapanır. Eski derse WhatsApp sorulmaz; başka
    // bir numaradan gelen imzalı buton yoklama yazmaz.
    [Fact]
    public async Task Attendance_question_buttons_record_attendance_only_from_the_teacher_phone()
    {
        var admin = await LoginAsync("admin@test.local", "Test1234!");
        var seeded = await SeedAsync(admin, "att", "0532 222 33 44");
        var recent = seeded.LessonIds[0];
        var old = seeded.LessonIds[1];
        var stranger = seeded.LessonIds[2];
        await MoveAsync(recent, DateTimeOffset.UtcNow.AddHours(-2));
        await MoveAsync(old, DateTimeOffset.UtcNow.AddDays(-3));
        await MoveAsync(stranger, DateTimeOffset.UtcNow.AddHours(-3));

        await RunAttendanceJobAsync();

        await using (var db = await _factory.CreateDbContextAsync())
        {
            var questionIds = await db.StaffNotifications
                .Where(n => n.Type == StaffNotificationType.AttendanceMissing && (n.ReferenceId == recent || n.ReferenceId == old))
                .Select(n => new { n.ReferenceId, n.Id })
                .ToListAsync();
            Assert.Equal(2, questionIds.Count);
            var recentQuestionId = questionIds.Single(q => q.ReferenceId == recent).Id;
            var oldQuestionId = questionIds.Single(q => q.ReferenceId == old).Id;
            var recentJob = await db.NotificationJobs.SingleAsync(j => j.ReferenceId == recentQuestionId);
            Assert.Equal(NotificationJobType.StaffAttendanceCheck, recentJob.Type);
            Assert.Equal(seeded.TeacherPhone, recentJob.RecipientPhoneNumber);
            Assert.False(await db.NotificationJobs.AnyAsync(j => j.ReferenceId == oldQuestionId));
        }

        using var anonymous = _factory.CreateClient();
        async Task TapAsync(string fromPhone, string action, Guid lessonId) =>
            (await anonymous.PostAsJsonAsync("/api/dev/whatsapp/simulate-rsvp", new { fromPhoneNumber = fromPhone, action, lessonId }))
            .EnsureSuccessStatusCode();

        await TapAsync("0532 222 33 44", AttendanceButtonPayload.AbsentAction, recent);
        // Invariant: imzalı ama başka numaradan gelen buton yoklama yazmaz.
        await TapAsync("0532 000 00 01", AttendanceButtonPayload.PresentAction, stranger);

        await using (var db = await _factory.CreateDbContextAsync())
        {
            var attendance = await db.LessonAttendances.SingleAsync(a => a.LessonId == recent);
            Assert.Equal(AttendanceStatus.Absent, attendance.Status);
            Assert.Equal(LessonStatus.Completed, (await db.Lessons.SingleAsync(l => l.Id == recent)).Status);
            Assert.True(await db.AuditLogs.AnyAsync(a => a.Action == "lesson.attendance_marked_via_whatsapp" && a.EntityId == attendance.Id));
            Assert.NotNull((await db.StaffNotifications.SingleAsync(n =>
                n.Type == StaffNotificationType.AttendanceMissing && n.ReferenceId == recent)).ReadAt);
            Assert.False(await db.LessonAttendances.AnyAsync(a => a.LessonId == stranger));

            // Invariant (AN5): kuyruktaki soru, yoklama girildikten sonra mesaj kurmaz - dispatcher
            // onu iptal eder; cevaplanmış soru WhatsApp'tan yeniden sorulmaz.
            var question = await db.StaffNotifications.SingleAsync(n =>
                n.Type == StaffNotificationType.AttendanceMissing && n.ReferenceId == recent);
            var pendingQuestion = await db.NotificationJobs.SingleAsync(j => j.ReferenceId == question.Id);
            using var scope = _factory.Services.CreateScope();
            Assert.Null(await NotificationMessageBuilder.BuildAsync(
                pendingQuestion, db, scope.ServiceProvider.GetRequiredService<IClock>(),
                scope.ServiceProvider.GetRequiredService<Microsoft.Extensions.Configuration.IConfiguration>()));

            // Henüz cevaplanmamış dersin sorusu ise iki butonlu kurulur.
            var strangerQuestion = await db.StaffNotifications.SingleAsync(n =>
                n.Type == StaffNotificationType.AttendanceMissing && n.ReferenceId == stranger);
            var strangerJob = await db.NotificationJobs.SingleAsync(j => j.ReferenceId == strangerQuestion.Id);
            var built = await NotificationMessageBuilder.BuildAsync(
                strangerJob, db, scope.ServiceProvider.GetRequiredService<IClock>(),
                scope.ServiceProvider.GetRequiredService<Microsoft.Extensions.Configuration.IConfiguration>());
            Assert.Equal(WhatsAppTemplateNames.StaffAttendanceCheck, built!.TemplateName);
            Assert.Equal(2, built.ButtonPayloads!.Count);
        }

        // İkinci dokunuş girilmiş yoklamayı değiştirmez.
        await TapAsync("0532 222 33 44", AttendanceButtonPayload.PresentAction, recent);
        await using (var db = await _factory.CreateDbContextAsync())
        {
            Assert.Equal(AttendanceStatus.Absent, (await db.LessonAttendances.SingleAsync(a => a.LessonId == recent)).Status);
        }
    }

    // Öğretmen düğme yerine "Geldi" yazarsa yoklama işlenmez (hangi derse ait olduğu belli değil);
    // olay "veli bulunamadı" diye değil personel nedeniyle kaydedilir ki teşhis doğru yöne gitsin.
    [Fact]
    public async Task Typed_reply_from_a_teacher_is_logged_as_a_staff_message_not_a_missing_guardian()
    {
        var admin = await LoginAsync("admin@test.local", "Test1234!");
        var seeded = await SeedAsync(admin, "typed", "0532 555 66 77");
        var lessonId = seeded.LessonIds[0];
        await MoveAsync(lessonId, DateTimeOffset.UtcNow.AddHours(-1));

        using var anonymous = _factory.CreateClient();
        (await anonymous.PostAsJsonAsync("/api/dev/whatsapp/simulate-text", new { fromPhoneNumber = "0532 555 66 77", body = "Geldi" }))
            .EnsureSuccessStatusCode();

        await using var db = await _factory.CreateDbContextAsync();
        Assert.False(await db.LessonAttendances.AnyAsync(a => a.LessonId == lessonId));
        // payload_json jsonb - LIKE çevrilmez; son olaylar bellekte süzülür.
        var webhookEvent = (await db.WhatsAppWebhookEvents.AsNoTracking()
                .OrderByDescending(e => e.ReceivedAt).Take(20).ToListAsync())
            .First(e => e.PayloadJson.Contains("905325556677"));
        Assert.Equal(WebhookEventStatus.Failed, webhookEvent.Status);
        Assert.Contains("Personel numarasından", webhookEvent.ProcessingError);
    }

    // AN9 - kullanıcı isteği: "yöneticiye tüm yoklama mesajları gidiyor gitmesin, sadece
    // öğretmenlere yoklama mesajları gitsin." Yönetici yoklama başlığını göremez ve açamaz; AN9'dan
    // önce açmış yöneticinin kalmış tercih satırı da ona soru düşürmez - soru yalnızca öğretmene.
    [Fact]
    public async Task Attendance_question_never_reaches_an_admin_even_with_a_legacy_opt_in()
    {
        var admin = await LoginAsync("admin@test.local", "Test1234!");
        var seeded = await SeedAsync(admin, "noadm", "0532 333 44 55");
        var lessonId = seeded.LessonIds[0];
        await MoveAsync(lessonId, DateTimeOffset.UtcNow.AddHours(-1));

        var defaults = await admin.GetFromJsonAsync<MyNotificationPreferences.PreferencesResponse>(
            "/api/me/notification-preferences", TestJson.Options);
        Assert.DoesNotContain(defaults!.Topics, t => t.Topic == StaffAlertTopic.AttendanceMissing);
        Assert.DoesNotContain(defaults.Topics, t => t.Topic == StaffAlertTopic.GuardianRsvp);

        try
        {
            // Invariant: açmaya çalışmak reddedilir.
            Assert.Equal(HttpStatusCode.BadRequest, (await admin.PutAsJsonAsync("/api/me/notification-preferences",
                new MyNotificationPreferences.UpdateRequest("0532 444 55 66",
                    [new MyNotificationPreferences.TopicUpdate(StaffAlertTopic.AttendanceMissing, WhatsApp: true, Email: false)]))).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await admin.PutAsJsonAsync("/api/me/notification-preferences",
                new MyNotificationPreferences.UpdateRequest("0532 444 55 66", null))).StatusCode);

            Guid adminUserId;
            await using (var db = await _factory.CreateDbContextAsync())
            {
                adminUserId = await db.Users.Where(u => u.Email == "admin@test.local").Select(u => u.Id).SingleAsync();
                // AN9'dan önce açılmış tercih satırı.
                db.StaffNotificationPreferences.Add(StaffNotificationPreference.Create(
                    adminUserId, StaffAlertTopic.AttendanceMissing, whatsApp: true, email: false, DateTimeOffset.UtcNow));
                await db.SaveChangesAsync();
            }

            await RunAttendanceJobAsync();

            await using (var db = await _factory.CreateDbContextAsync())
            {
                var questions = await db.StaffNotifications
                    .Where(n => n.Type == StaffNotificationType.AttendanceMissing && n.ReferenceId == lessonId)
                    .Select(n => new { n.Id, n.UserId })
                    .ToListAsync();
                Assert.DoesNotContain(questions, q => q.UserId == adminUserId);
                var question = Assert.Single(questions);
                var job = await db.NotificationJobs.SingleAsync(j => j.ReferenceId == question.Id);
                Assert.Equal(seeded.TeacherPhone, job.RecipientPhoneNumber);
                Assert.False(await db.NotificationJobs.AnyAsync(j => j.RecipientPhoneNumber == "+905324445566"));
                Assert.False(await StaffContacts.WantsWhatsAppAsync(db, adminUserId, UserRole.Admin, StaffAlertTopic.AttendanceMissing));
            }
        }
        finally
        {
            // Paylaşılan yönetici hesabını öbür testler için eski hâline döndür.
            await admin.PutAsJsonAsync("/api/me/notification-preferences", new MyNotificationPreferences.UpdateRequest("", null));
            await using var db = await _factory.CreateDbContextAsync();
            await db.StaffNotificationPreferences
                .Where(p => db.Users.Any(u => u.Id == p.UserId && u.Role == UserRole.Admin))
                .ExecuteDeleteAsync();
        }
    }

    private static async Task<NotificationJob> WaitForFinalAsync(AbderaDbContext db, Guid notificationId)
    {
        for (var i = 0; i < 30; i++)
        {
            var job = await db.NotificationJobs.AsNoTracking().SingleOrDefaultAsync(j => j.ReferenceId == notificationId);
            if (job is { Status: NotificationJobStatus.Sent or NotificationJobStatus.Failed or NotificationJobStatus.Cancelled }) return job;
            await Task.Delay(500);
        }
        throw new TimeoutException("Personel bildirimi gönderilmedi.");
    }
}
