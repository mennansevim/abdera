using System.Net;
using System.Net.Http.Json;
using Abdera.Api.Modules.Attendance.Domain;
using Abdera.Api.Modules.Auth.Features;
using Abdera.Api.Modules.Billing.Features;
using Abdera.Api.Modules.Messaging.Domain;
using Abdera.Api.Modules.Messaging.Features;
using Abdera.Api.Modules.Messaging.Infrastructure;
using Abdera.Api.Modules.Scheduling.Features;
using Abdera.Api.Shared;
using Microsoft.EntityFrameworkCore;

namespace Abdera.Tests.Integration;

// docs/10-decisions.md BA: ders günü + dersten önce hatırlatması. Ayrı sınıf, çünkü otomasyon ayarı
// tek satırlık ve bir sınıfın bütün testleri aynı veritabanını paylaşır. Tohum ders 17:00'de.
public class LessonReminderFlowTests(AbderaWebApplicationFactory factory) : IClassFixture<AbderaWebApplicationFactory>
{
    private async Task<HttpClient> CreateAdminClientAsync()
    {
        var client = factory.CreateClient();
        (await client.PostAsJsonAsync("/api/auth/login", new Login.Request("admin@test.local", "Test1234!"))).EnsureSuccessStatusCode();
        return client;
    }

    private static Task<HttpResponseMessage> SaveAsync(HttpClient admin, bool sameDay, bool beforeLesson, bool enabled = true) =>
        admin.PutAsJsonAsync("/api/notification-automation-settings", new AutomationSettings.UpdateRequest(
            60, enabled, true, beforeLesson, sameDay, new TimeOnly(12, 0), new TimeOnly(8, 0)));

    // En az iki gün sonraki ders: testin çalıştığı saat öğlen hatırlatmasını geçmişe düşürmesin.
    private static async Task<(Guid Id, DateTimeOffset StartAt)> FutureLessonAsync(AbderaDbContext db, Guid studentId)
    {
        var from = DateTimeOffset.UtcNow.AddDays(2);
        var lesson = await db.Lessons.AsNoTracking()
            .Where(l => l.StudentId == studentId && l.StartAt > from).OrderBy(l => l.StartAt).FirstAsync();
        return (lesson.Id, lesson.StartAt);
    }

    private static Task<List<NotificationJob>> RemindersAsync(AbderaDbContext db, Guid lessonId) =>
        db.NotificationJobs.AsNoTracking()
            .Where(j => j.ReferenceId == lessonId &&
                        (j.Type == NotificationJobType.LessonReminder || j.Type == NotificationJobType.LessonReminderSameDay))
            .OrderBy(j => j.ScheduledAt).ToListAsync();

    [Fact]
    public async Task Changing_the_setting_updates_lessons_that_already_exist()
    {
        await using var db = await factory.CreateDbContextAsync();
        var admin = await CreateAdminClientAsync();
        (await SaveAsync(admin, sameDay: false, beforeLesson: true)).EnsureSuccessStatusCode();
        var seeded = await MessagingFlowTests.SeedLessonAsync(admin, "remsync");
        var (lessonId, startAt) = await FutureLessonAsync(db, seeded.StudentId);
        Assert.Equal(NotificationJobType.LessonReminder, Assert.Single(await RemindersAsync(db, lessonId)).Type);

        (await SaveAsync(admin, sameDay: true, beforeLesson: true)).EnsureSuccessStatusCode();
        var both = await RemindersAsync(db, lessonId);
        Assert.Equal([NotificationJobType.LessonReminderSameDay, NotificationJobType.LessonReminder], both.Select(j => j.Type));
        Assert.Equal([startAt.AddHours(-5), startAt.AddHours(-1)], both.Select(j => j.ScheduledAt));
        Assert.All(both, j => Assert.Equal(NotificationJobStatus.Pending, j.Status));

        (await SaveAsync(admin, sameDay: true, beforeLesson: false)).EnsureSuccessStatusCode();
        Assert.Equal([NotificationJobStatus.Pending, NotificationJobStatus.Cancelled], (await RemindersAsync(db, lessonId)).Select(j => j.Status));

        (await SaveAsync(admin, sameDay: true, beforeLesson: false, enabled: false)).EnsureSuccessStatusCode();
        Assert.All(await RemindersAsync(db, lessonId), j => Assert.Equal(NotificationJobStatus.Cancelled, j.Status));

        // Kapatıp açmak ileri tarihli dersleri hatırlatmasız bırakmaz; aynı satırlar geri kurulur.
        (await SaveAsync(admin, sameDay: true, beforeLesson: true)).EnsureSuccessStatusCode();
        Assert.Equal(both.Select(j => (j.Id, j.ScheduledAt)), (await RemindersAsync(db, lessonId)).Select(j => (j.Id, j.ScheduledAt)));
        Assert.All(await RemindersAsync(db, lessonId), j => Assert.Equal(NotificationJobStatus.Pending, j.Status));

        var summary = await admin.GetFromJsonAsync<Notifications.SummaryResponse>("/api/notifications/summary", TestJson.Options);
        Assert.True(summary!.SameDayReminderEnabled);
        Assert.Equal(HttpStatusCode.BadRequest, (await SaveAsync(admin, sameDay: false, beforeLesson: false)).StatusCode);
    }

    // BA8: yeni sürüm açılırken hafta sonu dersi hâlâ 12:00'ye kurulu; ayar yeniden kaydedilmeden düzelir.
    [Fact]
    public async Task Startup_resync_moves_existing_weekend_reminders_once()
    {
        await using var db = await factory.CreateDbContextAsync();
        var admin = await CreateAdminClientAsync();
        (await SaveAsync(admin, sameDay: true, beforeLesson: true)).EnsureSuccessStatusCode();
        var seeded = await MessagingFlowTests.SeedLessonAsync(admin, "remweekend");
        var (lessonId, startAt) = await FutureLessonAsync(db, seeded.StudentId);
        var proposed = startAt.AddDays((6 - (int)startAt.AddHours(3).DayOfWeek + 7) % 7);
        var request = (await (await admin.PostAsJsonAsync($"/api/lessons/{lessonId}/change-requests",
            new ChangeRequests.CreateRequest("test", proposed, proposed.AddMinutes(45))))
            .Content.ReadFromJsonAsync<ChangeRequests.ChangeRequestResponse>(TestJson.Options))!;
        var saturdayId = (await (await admin.PostAsJsonAsync($"/api/change-requests/{request.Id}/approve", new { }))
            .Content.ReadFromJsonAsync<ChangeRequests.ApproveResponse>(TestJson.Options))!.NewLessonId;
        DateTimeOffset[] expected = [proposed.AddHours(-9), proposed.AddHours(-1)]; // 17:00 dersi: 08:00 ve 16:00
        Assert.Equal(expected, (await RemindersAsync(db, saturdayId)).Select(j => j.ScheduledAt));

        Task SetNoonAsync() => db.NotificationJobs
            .Where(j => j.ReferenceId == saturdayId && j.Type == NotificationJobType.LessonReminderSameDay)
            .ExecuteUpdateAsync(s => s.SetProperty(j => j.ScheduledAt, proposed.AddHours(-5)));

        await SetNoonAsync();
        await db.AuditLogs.Where(log => log.Action == LessonReminderResync.MarkerAction).ExecuteDeleteAsync();
        await LessonReminderResync.RunOnceAsync(factory.Services);
        Assert.Equal(expected, (await RemindersAsync(db, saturdayId)).Select(j => j.ScheduledAt));
        Assert.Equal(1, await db.AuditLogs.CountAsync(log => log.Action == LessonReminderResync.MarkerAction));

        await SetNoonAsync();
        await LessonReminderResync.RunOnceAsync(factory.Services);
        Assert.Equal(proposed.AddHours(-5), (await RemindersAsync(db, saturdayId))[0].ScheduledAt);
    }

    [Fact]
    public async Task Moving_a_lesson_cancels_both_reminders_and_plans_both_for_the_new_time()
    {
        await using var db = await factory.CreateDbContextAsync();
        var admin = await CreateAdminClientAsync();
        (await SaveAsync(admin, sameDay: true, beforeLesson: true)).EnsureSuccessStatusCode();
        var seeded = await MessagingFlowTests.SeedLessonAsync(admin, "remmove");
        var (lessonId, startAt) = await FutureLessonAsync(db, seeded.StudentId);

        var proposed = startAt.AddDays(1).AddHours(1);
        var request = (await (await admin.PostAsJsonAsync($"/api/lessons/{lessonId}/change-requests",
            new ChangeRequests.CreateRequest("test", proposed, proposed.AddMinutes(45))))
            .Content.ReadFromJsonAsync<ChangeRequests.ChangeRequestResponse>(TestJson.Options))!;
        var approved = (await (await admin.PostAsJsonAsync($"/api/change-requests/{request.Id}/approve", new { }))
            .Content.ReadFromJsonAsync<ChangeRequests.ApproveResponse>(TestJson.Options))!;

        Assert.All(await RemindersAsync(db, lessonId), j => Assert.Equal(NotificationJobStatus.Cancelled, j.Status));
        Assert.Equal([proposed.AddHours(-6), proposed.AddHours(-1)],
            (await RemindersAsync(db, approved.NewLessonId)).Select(j => j.ScheduledAt));
    }

    [Fact]
    public async Task Makeup_lesson_gets_the_same_reminders_as_a_regular_lesson()
    {
        await using var db = await factory.CreateDbContextAsync();
        var admin = await CreateAdminClientAsync();
        (await SaveAsync(admin, sameDay: true, beforeLesson: true)).EnsureSuccessStatusCode();
        var seeded = await MessagingFlowTests.SeedLessonAsync(admin, "remmakeup");
        var (lessonId, startAt) = await FutureLessonAsync(db, seeded.StudentId);
        var instrumentId = await db.Lessons.Where(l => l.Id == lessonId).Select(l => l.InstrumentId).SingleAsync();
        (await admin.PostAsJsonAsync($"/api/lessons/{lessonId}/cancel",
            new CancelLesson.Request(CancelLesson.CancelledBy.Guardian, "test"))).EnsureSuccessStatusCode();
        var creditId = await db.MakeupCredits.Where(c => c.SourceLessonId == lessonId).Select(c => c.Id).SingleAsync();

        var makeupStart = startAt.AddDays(1);
        var response = await admin.PostAsJsonAsync($"/api/makeup-credits/{creditId}/use",
            new MakeupCredits.UseRequest(seeded.TeacherId, instrumentId, makeupStart, 45));
        response.EnsureSuccessStatusCode();
        var makeupLessonId = (await response.Content.ReadFromJsonAsync<MakeupCredits.UseResponse>(TestJson.Options))!.NewLessonId;

        Assert.Equal([makeupStart.AddHours(-5), makeupStart.AddHours(-1)],
            (await RemindersAsync(db, makeupLessonId)).Select(j => j.ScheduledAt));
    }

    [Theory]
    [InlineData("answered", NotificationJobStatus.Cancelled)]
    [InlineData("silent", NotificationJobStatus.Sent)]
    // "Gelemiyoruz" denip iptal edilen ders geri kondu: o yanıt artık geçerli değil.
    [InlineData("stale", NotificationJobStatus.Sent)]
    // BA9: veli uygulamadan önceden yanıtladı, ilk hatırlatma da gitmez.
    [InlineData("portal-first", NotificationJobStatus.Cancelled)]
    // Yanıtı yönetici girdiyse veli henüz bir şey görmemiştir: ilk hatırlatma gider.
    [InlineData("admin-first", NotificationJobStatus.Sent)]
    public async Task Reminder_goes_only_when_the_guardian_has_not_answered(string scenario, NotificationJobStatus expected)
    {
        await using var db = await factory.CreateDbContextAsync();
        var admin = await CreateAdminClientAsync();
        (await SaveAsync(admin, sameDay: true, beforeLesson: true)).EnsureSuccessStatusCode();
        var seeded = await MessagingFlowTests.SeedLessonAsync(admin, "remrsvp" + scenario);
        var (lessonId, _) = await FutureLessonAsync(db, seeded.StudentId);
        var now = DateTimeOffset.UtcNow;

        if (!scenario.EndsWith("-first"))
            await db.NotificationJobs.Where(j => j.ReferenceId == lessonId && j.Type == NotificationJobType.LessonReminderSameDay)
                .ExecuteUpdateAsync(s => s.SetProperty(j => j.Status, NotificationJobStatus.Sent).SetProperty(j => j.SentAt, now));
        if (scenario != "silent")
        {
            var rsvp = LessonRsvp.Create(lessonId, seeded.GuardianId, now);
            rsvp.Respond(RsvpResponse.NotAttending, scenario switch
            {
                "portal-first" => RsvpSource.GuardianWeb,
                "admin-first" => RsvpSource.Admin,
                _ => RsvpSource.WhatsApp,
            }, now);
            db.LessonRsvps.Add(rsvp);
            await db.SaveChangesAsync();
        }
        if (scenario == "stale")
            await db.Lessons.Where(l => l.Id == lessonId).ExecuteUpdateAsync(s => s.SetProperty(l => l.UpdatedAt, now.AddMinutes(1)));

        await db.NotificationJobs.Where(j => j.ReferenceId == lessonId && j.Type == NotificationJobType.LessonReminder)
            .ExecuteUpdateAsync(s => s.SetProperty(j => j.ScheduledAt, now.AddMinutes(-1)));

        var status = NotificationJobStatus.Pending;
        for (var i = 0; i < 40 && status is NotificationJobStatus.Pending or NotificationJobStatus.Processing; i++)
        {
            await Task.Delay(250);
            status = (await RemindersAsync(db, lessonId)).Single(j => j.Type == NotificationJobType.LessonReminder).Status;
        }
        Assert.Equal(expected, status);
    }
}
