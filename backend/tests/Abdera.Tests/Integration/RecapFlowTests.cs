using System.Net;
using System.Net.Http.Json;
using Abdera.Api.Modules.Attendance.Domain;
using Abdera.Api.Modules.Auth.Features;
using Abdera.Api.Modules.People.Domain;
using Abdera.Api.Modules.People.Features;
using Abdera.Api.Modules.Progress.Domain;
using Abdera.Api.Modules.Recap.Features;
using Abdera.Api.Modules.Scheduling.Domain;
using Abdera.Api.Modules.Show.Domain;

namespace Abdera.Tests.Integration;

// Yıl özeti gerçek oturum + PostgreSQL üzerinden (docs/10-decisions.md BL).
public class RecapFlowTests(AbderaWebApplicationFactory factory) : IClassFixture<AbderaWebApplicationFactory>, IAsyncLifetime
{
    // Okulun kaydı 2019'da başlar: aşağıdaki dönemlerde tahmin (BL7) devreye girmez.
    public async Task InitializeAsync() => await SeedAsync(2019, "İlkyıl");
    public Task DisposeAsync() => Task.CompletedTask;

    private static readonly TimeZoneInfo Istanbul = TimeZoneInfo.FindSystemTimeZoneById("Europe/Istanbul");

    [Fact]
    public async Task Student_recap_counts_attended_lessons_and_never_exposes_absence_or_surname()
    {
        // 2024: diğer testin 2025 verisiyle karışmaz.
        var seeded = await SeedAsync(2024, "Gizlisoyad");
        var admin = await AdminAsync();

        var response = await admin.GetAsync($"/api/recap/students/{seeded.StudentId}?period=2024");
        var body = await response.Content.ReadAsStringAsync();
        Assert.True(response.StatusCode == HttpStatusCode.OK, $"{response.StatusCode}: {body}");
        var recap = (await response.Content.ReadFromJsonAsync<Recap.StudentResponse>(TestJson.Options))!;

        // Dört salı dersi: geldi, geldi, gelmedi, geldi + karta elle yazılan bir gün.
        Assert.Equal(4, recap.Lessons);
        Assert.Equal(180, recap.Minutes);
        Assert.True(recap.MinutesPartial);
        Assert.Equal(2, recap.LongestStreak);
        Assert.Equal(1, recap.Excellent);
        Assert.Equal("17:00", recap.TopTime);
        Assert.Equal([1, 3, 0, 0, 0, 0, 0], recap.Weekdays);
        Assert.Equal(["Menuet"], recap.Pieces);
        Assert.Equal("Bahar Gösterisi", Assert.Single(recap.Shows).Title);
        Assert.False(recap.Period.InProgress);
        Assert.Null(recap.Period.EstimatedFrom);
        Assert.DoesNotContain("Gizlisoyad", body);
        Assert.DoesNotContain("absent", body, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task School_recap_counts_the_period_only()
    {
        await SeedAsync(2025, "Okuloğlu");
        var admin = await AdminAsync();

        var recap = (await admin.GetFromJsonAsync<Recap.SchoolResponse>("/api/recap/school?period=2025", TestJson.Options))!;
        Assert.Equal((1, 3, 4, 1), (recap.Students, recap.Sessions, recap.Attendances, recap.NewStudents));
        Assert.Equal((1, 1), (recap.Shows, recap.Performers));
        Assert.Equal(1, Assert.Single(recap.Branches).Count);

        var empty = (await admin.GetFromJsonAsync<Recap.SchoolResponse>("/api/recap/school?period=2021", TestJson.Options))!;
        Assert.Equal((0, 0, 0), (empty.Students, empty.Sessions, empty.Shows));
        Assert.Null(empty.TopTime);
    }

    [Fact]
    public async Task Bad_period_unknown_student_and_anonymous_requests_are_rejected()
    {
        var admin = await AdminAsync();
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.GetAsync("/api/recap/school?period=dun")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await admin.GetAsync($"/api/recap/students/{Guid.NewGuid()}?period=2025")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await factory.CreateClient().GetAsync("/api/recap/school?period=2025")).StatusCode);
    }

    // Veli, okul açana kadar hiçbir şey görmez; açılınca yalnızca kendi çocuğunun açılmış dönemini okur (BL4).
    [Fact]
    public async Task Guardian_sees_only_their_own_child_and_only_the_published_period()
    {
        var mine = await SeedAsync(2023, "Veliçocuğu");
        var other = await SeedAsync(2023, "Başkasınınki");
        var guardian = await GuardianAsync("05329990001", mine.StudentId);
        var admin = await AdminAsync();
        var recapUrl = $"/api/guardian/me/students/{mine.StudentId}/recap";

        var closed = (await guardian.GetFromJsonAsync<GuardianRecap.AvailableResponse>("/api/guardian/me/recap", TestJson.Options))!;
        Assert.Null(closed.Period);
        Assert.Empty(closed.StudentIds);
        Assert.Equal(HttpStatusCode.NotFound, (await guardian.GetAsync(recapUrl)).StatusCode);

        Assert.Equal(HttpStatusCode.BadRequest, (await PublishAsync(admin, "dun")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await PublishAsync(guardian, "2023")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await PublishAsync(admin, "2023")).StatusCode);

        var open = (await guardian.GetFromJsonAsync<GuardianRecap.AvailableResponse>("/api/guardian/me/recap", TestJson.Options))!;
        Assert.Equal("2023", open.Period);
        Assert.Equal(mine.StudentId, Assert.Single(open.StudentIds));

        // Dönem sorgudan seçilemez: her zaman okulun açtığı dönem gelir.
        var body = await guardian.GetStringAsync($"{recapUrl}?period=2022");
        var recap = System.Text.Json.JsonSerializer.Deserialize<Recap.StudentResponse>(body, TestJson.Options)!;
        Assert.Equal(("2023", 4), (recap.Period.Key, recap.Lessons));
        Assert.DoesNotContain("Veliçocuğu", body);
        Assert.Equal(HttpStatusCode.Forbidden, (await guardian.GetAsync($"/api/guardian/me/students/{other.StudentId}/recap")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await guardian.GetAsync($"/api/recap/students/{mine.StudentId}?period=2023")).StatusCode);

        // Dersi olmayan dönem açılırsa çocuk listede görünmez.
        (await PublishAsync(admin, "2021")).EnsureSuccessStatusCode();
        Assert.Empty((await guardian.GetFromJsonAsync<GuardianRecap.AvailableResponse>("/api/guardian/me/recap", TestJson.Options))!.StudentIds);

        (await PublishAsync(admin, null)).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.NotFound, (await guardian.GetAsync(recapUrl)).StatusCode);
        await using var db = await factory.CreateDbContextAsync();
        Assert.Equal(3, db.AuditLogs.Count(log => log.Action == "recap.guardian_period_changed"));
    }

    // Kayıt 2019 Martında başladı: 2019'un sayıları yılın tamamına oranlanır, seri ve "Çok iyi" gerçek kalır.
    [Fact]
    public async Task Year_with_late_records_scales_lessons_and_minutes_only()
    {
        var seeded = await SeedAsync(2019, "Yarımyıl");
        var recap = (await (await AdminAsync()).GetFromJsonAsync<Recap.StudentResponse>($"/api/recap/students/{seeded.StudentId}?period=2019", TestJson.Options))!;
        // İlk ders 5 Mart: 365 / 302 gün. 4 ders → 5, 180 dakika → 218.
        Assert.Equal(new DateOnly(2019, 3, 5), recap.Period.EstimatedFrom);
        Assert.Equal((5, 218), (recap.Lessons, recap.Minutes));
        Assert.Equal((2, 1), (recap.LongestStreak, recap.Excellent));
    }

    private async Task<HttpClient> GuardianAsync(string phone, Guid studentId)
    {
        var admin = await AdminAsync();
        var created = await admin.PostAsJsonAsync("/api/guardians", new Guardians.CreateRequest("Ayşe", "Veli", phone));
        created.EnsureSuccessStatusCode();
        var guardian = (await created.Content.ReadFromJsonAsync<Guardians.GuardianResponse>(TestJson.Options))!;
        (await admin.PostAsJsonAsync($"/api/students/{studentId}/guardians", new LinkGuardianToStudent.Request(guardian.Id, "anne", true))).EnsureSuccessStatusCode();
        var issued = await admin.PostAsync($"/api/guardians/{guardian.Id}/reset-password", null);
        var password = (await issued.Content.ReadFromJsonAsync<Guardians.ResetPasswordResponse>(TestJson.Options))!.Password;
        var client = factory.CreateClient();
        (await client.PostAsJsonAsync("/api/guardian/login", new GuardianAuth.LoginRequest(guardian.PhoneNumber, password))).EnsureSuccessStatusCode();
        return client;
    }

    private static Task<HttpResponseMessage> PublishAsync(HttpClient client, string? period) =>
        client.PutAsJsonAsync("/api/recap/guardian-period", new GuardianRecap.PublishedPeriod(period));

    private async Task<(Guid StudentId, Guid TeacherId)> SeedAsync(int year, string lastName)
    {
        await using var db = await factory.CreateDbContextAsync();
        var now = DateTimeOffset.UtcNow;
        var code = $"T{Guid.NewGuid():N}"[..12];
        var branch = Instrument.Create($"Branş {code}", code);
        var teacher = Teacher.Create("Elif", lastName, now);
        var student = Student.Create("Defne", lastName, new DateOnly(2014, 1, 1), now);
        db.AddRange(branch, teacher, student);
        await db.SaveChangesAsync();

        // Martın ilk salısı.
        var tuesday = new DateOnly(year, 3, 1);
        while (tuesday.DayOfWeek != DayOfWeek.Tuesday) tuesday = tuesday.AddDays(1);
        var enrollment = Enrollment.Create(student.Id, teacher.Id, branch.Id, CourseKind.Individual, tuesday, now);
        db.Add(enrollment);
        await db.SaveChangesAsync();
        var series = LessonSeries.Create(enrollment.Id, DayOfWeek.Tuesday, new TimeOnly(17, 0), 60, tuesday, null, now);
        db.Add(series);
        await db.SaveChangesAsync();

        AttendanceStatus[] statuses = [AttendanceStatus.Present, AttendanceStatus.Present, AttendanceStatus.Absent, AttendanceStatus.Present];
        for (var i = 0; i < statuses.Length; i++)
        {
            var start = LessonGenerator.ToUtcInstant(tuesday.AddDays(7 * i), new TimeOnly(17, 0), Istanbul);
            var lesson = Lesson.CreateFromSeries(series.Id, student.Id, teacher.Id, branch.Id, start, start.AddHours(1), now);
            db.Add(lesson);
            db.Add(LessonAttendance.Create(lesson.Id, statuses[i], teacher.Id, null, now));
            if (i == 0) db.Add(LessonNote.Create(lesson.Id, teacher.Id, null, "Güzel", null, null, "Menuet", null, now, rating: 5));
        }
        // İlk satır sistemde dersi olan güne denk gelir, ikinci kez sayılmaz.
        db.Add(ManualAttendanceEntry.Create(enrollment.Id, tuesday, null, now));
        db.Add(ManualAttendanceEntry.Create(enrollment.Id, tuesday.AddDays(-1), null, now));

        var show = ShowEvent.Create("Bahar Gösterisi", null, LessonGenerator.ToUtcInstant(new DateOnly(year, 5, 20), new TimeOnly(15, 0), Istanbul), now);
        db.Add(show);
        db.Add(ShowItem.Create(show.Id, 0, ShowItemKind.Performance, null, student.Id, branch.Id, teacher.Id, "Menuet", null, 3, null, now));
        await db.SaveChangesAsync();
        return (student.Id, teacher.Id);
    }

    private async Task<HttpClient> AdminAsync()
    {
        var client = factory.CreateClient();
        (await client.PostAsJsonAsync("/api/auth/login", new Login.Request("admin@test.local", "Test1234!"))).EnsureSuccessStatusCode();
        return client;
    }
}
