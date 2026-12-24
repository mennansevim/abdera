using System.Net.Http.Json;
using Abdera.Api.Modules.Auth.Features;
using Abdera.Api.Modules.Messaging.Domain;
using Abdera.Api.Modules.Messaging.Infrastructure;
using Abdera.Api.Modules.People.Features;
using Abdera.Api.Shared;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace Abdera.Tests.Integration;

// Belirli numaralara gönderimde istisna fırlatan istemci: "bir mesajın hatası diğerlerini
// düşürmesin" kuralı gerçek dispatcher döngüsüyle sınanabilsin diye.
public class ThrowingWhatsAppClient : IWhatsAppClient
{
    public static readonly HashSet<string> ThrowFor = [];
    // Sağlayıcının reddettiği numaralar (istisna değil, başarısız sonuç).
    public static readonly HashSet<string> RejectFor = [];

    public Task<WhatsAppSendResult> SendTemplateAsync(
        string toPhoneNumber, string templateName, IReadOnlyDictionary<string, string> parameters,
        IReadOnlyList<string>? buttonPayloads = null, CancellationToken cancellationToken = default)
    {
        lock (ThrowFor)
        {
            if (ThrowFor.Contains(toPhoneNumber)) throw new InvalidOperationException("test hatası");
        }
        lock (RejectFor)
        {
            if (RejectFor.Contains(toPhoneNumber)) return Task.FromResult(new WhatsAppSendResult(false, null, "HTTP 400"));
        }
        return Task.FromResult(new WhatsAppSendResult(true, $"fake-{Guid.NewGuid()}", null));
    }

    public Task<WhatsAppSendResult> SendAuthenticationCodeAsync(
        string toPhoneNumber, string templateName, string code, CancellationToken cancellationToken = default) =>
        Task.FromResult(new WhatsAppSendResult(true, $"fake-{Guid.NewGuid()}", null));

    public Task<WhatsAppSendResult> SendFreeTextAsync(
        string toPhoneNumber, string body, CancellationToken cancellationToken = default) =>
        Task.FromResult(new WhatsAppSendResult(true, $"fake-{Guid.NewGuid()}", null));
}

public class ThrowingWhatsAppWebApplicationFactory : AbderaWebApplicationFactory
{
    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        base.ConfigureWebHost(builder);
        builder.ConfigureTestServices(services =>
        {
            services.RemoveAll<IWhatsAppClient>();
            services.AddSingleton<IWhatsAppClient, ThrowingWhatsAppClient>();
        });
    }
}

// docs/10-decisions.md BH: canlıda numarası değişmiş bir velinin hatırlatması, aynı turdaki dört
// mesajı birden PROCESSING'de takılı bırakmıştı.
public class NotificationDispatchRecoveryTests(ThrowingWhatsAppWebApplicationFactory factory)
    : IClassFixture<ThrowingWhatsAppWebApplicationFactory>
{
    private async Task<HttpClient> CreateAdminClientAsync()
    {
        var client = factory.CreateClient();
        (await client.PostAsJsonAsync("/api/auth/login", new Login.Request("admin@test.local", "Test1234!"))).EnsureSuccessStatusCode();
        return client;
    }

    // Seri bugünden başlayabilir; hatırlatma anı testin saatine bağlı kalmasın diye ileri bir ders.
    private static async Task<NotificationJob> FutureReminderAsync(AbderaDbContext db, Guid studentId)
    {
        var from = DateTimeOffset.UtcNow.AddDays(2);
        var lessonId = await db.Lessons.Where(l => l.StudentId == studentId && l.StartAt > from)
            .OrderBy(l => l.StartAt).Select(l => l.Id).FirstAsync();
        return await db.NotificationJobs.AsNoTracking()
            .SingleAsync(j => j.Type == NotificationJobType.LessonReminder && j.ReferenceId == lessonId);
    }

    private static async Task<NotificationJob> WaitAsync(AbderaDbContext db, Guid jobId, Func<NotificationJob, bool> until)
    {
        NotificationJob job = null!;
        for (var i = 0; i < 60; i++)
        {
            job = await db.NotificationJobs.AsNoTracking().SingleAsync(j => j.Id == jobId);
            if (until(job)) return job;
            await Task.Delay(250);
        }
        Assert.Fail($"Beklenen duruma gelmedi: {job.Status}, deneme {job.AttemptCount}, {job.LastError}");
        return job;
    }

    private static Task<int> MakeDueAsync(AbderaDbContext db, params Guid[] jobIds)
    {
        var due = DateTimeOffset.UtcNow.AddMinutes(-1);
        return db.NotificationJobs.Where(j => jobIds.Contains(j.Id))
            .ExecuteUpdateAsync(s => s.SetProperty(j => j.ScheduledAt, due));
    }

    [Fact]
    public async Task One_failing_message_does_not_block_the_others_in_the_same_round()
    {
        await using var db = await factory.CreateDbContextAsync();
        var admin = await CreateAdminClientAsync();
        var throwing = await FutureReminderAsync(db, (await MessagingFlowTests.SeedLessonAsync(admin, "recthrow")).StudentId);
        var orphan = await FutureReminderAsync(db, (await MessagingFlowTests.SeedLessonAsync(admin, "recorphan")).StudentId);
        var good = await FutureReminderAsync(db, (await MessagingFlowTests.SeedLessonAsync(admin, "recgood")).StudentId);
        lock (ThrowingWhatsAppClient.ThrowFor) ThrowingWhatsAppClient.ThrowFor.Add(throwing.RecipientPhoneNumber);
        // Hiçbir velide kayıtlı olmayan numara.
        await db.NotificationJobs.Where(j => j.Id == orphan.Id)
            .ExecuteUpdateAsync(s => s.SetProperty(j => j.RecipientPhoneNumber, "+905550009999"));

        await MakeDueAsync(db, throwing.Id, orphan.Id, good.Id);

        await WaitAsync(db, good.Id, j => j.Status == NotificationJobStatus.Sent);
        // Hatalı olanlar takılı kalmaz: denemeler bitince Mesaj Merkezi'nde nedeniyle görünür.
        var failed = await WaitAsync(db, throwing.Id, j => j.Status == NotificationJobStatus.Failed);
        Assert.Contains("beklenmeyen", failed.LastError);
        var unknown = await WaitAsync(db, orphan.Id, j => j.Status == NotificationJobStatus.Failed);
        Assert.Contains("veli bulunamadı", unknown.LastError);
    }

    [Fact]
    public async Task Interrupted_send_is_retried_only_while_the_lesson_is_still_ahead()
    {
        await using var db = await factory.CreateDbContextAsync();
        var admin = await CreateAdminClientAsync();
        var ahead = await FutureReminderAsync(db, (await MessagingFlowTests.SeedLessonAsync(admin, "recahead")).StudentId);
        var past = await FutureReminderAsync(db, (await MessagingFlowTests.SeedLessonAsync(admin, "recpast")).StudentId);
        var running = await FutureReminderAsync(db, (await MessagingFlowTests.SeedLessonAsync(admin, "recrun")).StudentId);

        var yesterday = DateTimeOffset.UtcNow.AddDays(-1);
        await db.Lessons.Where(l => l.Id == past.ReferenceId).ExecuteUpdateAsync(s => s
            .SetProperty(l => l.StartAt, yesterday).SetProperty(l => l.EndAt, yesterday.AddMinutes(45)));

        // Kesinti: job alınmış (deneme 1) ama sonucu hiç yazılmamış. "running" daha yeni alındı.
        var now = DateTimeOffset.UtcNow;
        Guid[] interrupted = [ahead.Id, past.Id];
        await db.NotificationJobs.Where(j => interrupted.Contains(j.Id) || j.Id == running.Id).ExecuteUpdateAsync(s => s
            .SetProperty(j => j.Status, NotificationJobStatus.Processing).SetProperty(j => j.AttemptCount, 1)
            .SetProperty(j => j.ScheduledAt, now.AddMinutes(-21))
            .SetProperty(j => j.UpdatedAt, j => j.Id == running.Id ? now : now.AddMinutes(-20)));

        var sent = await WaitAsync(db, ahead.Id, j => j.Status == NotificationJobStatus.Sent);
        Assert.Equal(2, sent.AttemptCount);
        await WaitAsync(db, past.Id, j => j.Status == NotificationJobStatus.Cancelled);
        Assert.False(await db.WhatsAppMessages.AnyAsync(m => m.NotificationJobId == past.Id));
        Assert.Equal(NotificationJobStatus.Processing,
            (await db.NotificationJobs.AsNoTracking().SingleAsync(j => j.Id == running.Id)).Status);
    }

    [Fact]
    public async Task Changing_a_guardian_phone_moves_pending_messages_but_not_staff_ones()
    {
        await using var db = await factory.CreateDbContextAsync();
        var admin = await CreateAdminClientAsync();
        var seeded = await MessagingFlowTests.SeedLessonAsync(admin, "recphone");
        var reminder = await FutureReminderAsync(db, seeded.StudentId);
        var oldPhone = reminder.RecipientPhoneNumber;
        // Öğretmen aynı zamanda veli: aynı numaraya kurulmuş personel mesajı yerinde kalmalı.
        var staffJob = NotificationJob.Create(NotificationJobType.TeacherRsvpAlert, oldPhone, "lesson",
            reminder.ReferenceId, DateTimeOffset.UtcNow.AddDays(1), DateTimeOffset.UtcNow);
        db.NotificationJobs.Add(staffJob);
        await db.SaveChangesAsync();

        var newPhone = $"0555{TestPhones.NextDigits()}";
        (await admin.PatchAsJsonAsync($"/api/guardians/{seeded.GuardianId}",
            new Guardians.UpdateRequest("Velirecphone", "Soyad", newPhone))).EnsureSuccessStatusCode();

        var normalized = "+90" + newPhone[1..];
        Assert.Equal(normalized, (await FutureReminderAsync(db, seeded.StudentId)).RecipientPhoneNumber);
        var left = await db.NotificationJobs.AsNoTracking()
            .Where(j => j.RecipientPhoneNumber == oldPhone && j.Status == NotificationJobStatus.Pending).ToListAsync();
        Assert.Equal(staffJob.Id, Assert.Single(left).Id);
    }

    // BH2: düzeltmeden önce numarası değişmiş velilerin hatırlatmaları açılışta bir kez taşınır.
    [Fact]
    public async Task Startup_resync_moves_reminders_left_on_an_old_number()
    {
        await using var db = await factory.CreateDbContextAsync();
        var admin = await CreateAdminClientAsync();
        var seeded = await MessagingFlowTests.SeedLessonAsync(admin, "recresync");
        var reminder = await FutureReminderAsync(db, seeded.StudentId);
        await db.NotificationJobs.Where(j => j.Id == reminder.Id)
            .ExecuteUpdateAsync(s => s.SetProperty(j => j.RecipientPhoneNumber, "+905550008888"));

        await db.AuditLogs.Where(log => log.Action == LessonReminderResync.MarkerAction).ExecuteDeleteAsync();
        await LessonReminderResync.RunOnceAsync(factory.Services);

        var after = await FutureReminderAsync(db, seeded.StudentId);
        Assert.Equal(reminder.RecipientPhoneNumber, after.RecipientPhoneNumber);
        Assert.Equal(reminder.ScheduledAt, after.ScheduledAt);
        Assert.Equal(NotificationJobStatus.Pending, after.Status);
    }

    private static async Task<Guardians.GuardianResponse> CreateGuardianWithoutConsentAsync(HttpClient admin)
    {
        var phone = TestPhones.Next();
        var guardian = (await (await admin.PostAsJsonAsync("/api/guardians", new Guardians.CreateRequest("Karşılama", "Velisi", phone)))
            .Content.ReadFromJsonAsync<Guardians.GuardianResponse>(TestJson.Options))!;
        (await admin.PatchAsJsonAsync($"/api/guardians/{guardian.Id}",
            new Guardians.UpdateRequest("Karşılama", "Velisi", phone, NotificationConsent: false))).EnsureSuccessStatusCode();
        return guardian;
    }

    private static Task<NotificationJob> WelcomeJobAsync(AbderaDbContext db, Guid guardianId) =>
        db.NotificationJobs.AsNoTracking().SingleAsync(j => j.Type == NotificationJobType.GuardianWelcome && j.ReferenceId == guardianId);

    // BK: gitmeyen karşılama da Mesaj Merkezi'nde görünür; ikinci şifre üretimi aynı satırı tamamlar.
    [Fact]
    public async Task Failed_welcome_is_recorded_and_the_next_password_completes_the_same_row()
    {
        await using var db = await factory.CreateDbContextAsync();
        var admin = await CreateAdminClientAsync();
        var guardian = await CreateGuardianWithoutConsentAsync(admin);

        lock (ThrowingWhatsAppClient.RejectFor) ThrowingWhatsAppClient.RejectFor.Add(guardian.PhoneNumber);
        (await admin.PostAsync($"/api/guardians/{guardian.Id}/reset-password", null)).EnsureSuccessStatusCode();
        var failed = await WelcomeJobAsync(db, guardian.Id);
        Assert.Equal(NotificationJobStatus.Failed, failed.Status);
        Assert.Equal("HTTP 400", failed.LastError);
        Assert.False(await db.WhatsAppMessages.AnyAsync(m => m.GuardianId == guardian.Id));
        Assert.True((await db.Guardians.AsNoTracking().SingleAsync(g => g.Id == guardian.Id)).WelcomeMessagePending);

        lock (ThrowingWhatsAppClient.RejectFor) ThrowingWhatsAppClient.RejectFor.Remove(guardian.PhoneNumber);
        (await admin.PostAsync($"/api/guardians/{guardian.Id}/reset-password", null)).EnsureSuccessStatusCode();
        var sent = await WelcomeJobAsync(db, guardian.Id);
        Assert.Equal(failed.Id, sent.Id);
        Assert.Equal(NotificationJobStatus.Sent, sent.Status);
        Assert.Null(sent.LastError);
    }

    // BK: "Yeniden dene" onayı kapalı velide de çalışır, borcu kapatır; borç kapandıysa ikinci mesaj gitmez.
    [Fact]
    public async Task Retrying_a_failed_welcome_sends_it_once_even_without_consent()
    {
        await using var db = await factory.CreateDbContextAsync();
        var admin = await CreateAdminClientAsync();
        var guardian = await CreateGuardianWithoutConsentAsync(admin);

        lock (ThrowingWhatsAppClient.RejectFor) ThrowingWhatsAppClient.RejectFor.Add(guardian.PhoneNumber);
        (await admin.PostAsync($"/api/guardians/{guardian.Id}/reset-password", null)).EnsureSuccessStatusCode();
        lock (ThrowingWhatsAppClient.RejectFor) ThrowingWhatsAppClient.RejectFor.Remove(guardian.PhoneNumber);

        var jobId = (await WelcomeJobAsync(db, guardian.Id)).Id;
        (await admin.PostAsync($"/api/notifications/{jobId}/retry", null)).EnsureSuccessStatusCode();
        await WaitAsync(db, jobId, j => j.Status == NotificationJobStatus.Sent);
        Assert.False((await db.Guardians.AsNoTracking().SingleAsync(g => g.Id == guardian.Id)).WelcomeMessagePending);
        Assert.Equal(1, await db.AuditLogs.CountAsync(a => a.Action == "guardian.welcome_message_sent" && a.EntityId == guardian.Id));

        await db.NotificationJobs.Where(j => j.Id == jobId)
            .ExecuteUpdateAsync(s => s.SetProperty(j => j.Status, NotificationJobStatus.Pending));
        await WaitAsync(db, jobId, j => j.Status == NotificationJobStatus.Cancelled);
        Assert.Equal(1, await db.WhatsAppMessages.CountAsync(m => m.GuardianId == guardian.Id));
    }
}
