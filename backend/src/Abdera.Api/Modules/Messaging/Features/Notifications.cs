using System.Linq.Expressions;
using Abdera.Api.Modules.Messaging.Domain;
using Abdera.Api.Modules.Scheduling.Features;
using Abdera.Api.Shared;
using Microsoft.EntityFrameworkCore;

namespace Abdera.Api.Modules.Messaging.Features;

// docs/07-api.md GET/POST /api/notifications - admin panelinde bildirim durumu listesi ve
// FAILED job'lar için "yeniden dene" (abdera-notification skill madde 10).
public static class Notifications
{
    public record NotificationJobResponse(
        Guid Id, NotificationJobType Type, string RecipientPhoneNumber, string ReferenceType, Guid ReferenceId,
        DateTimeOffset ScheduledAt, NotificationJobStatus Status, int AttemptCount, string? LastError, DateTimeOffset? SentAt,
        string? GuardianName, string? StudentName, string? LessonType,
        string? DeliveryStatus = null, string? DeliveryError = null, DateTimeOffset? DeliveryUpdatedAt = null,
        DateTimeOffset? UpdatedAt = null,
        string? RecipientName = null, string? Summary = null);

    // Mesaj Merkezi > Gönderim kayıtları görünümleri (docs/10-decisions.md AP). Parametre yoksa
    // eski sıralama (durum filtresi + planlanan tarih, yeniden eskiye) aynen kalır.
    public enum NotificationListView
    {
        Recent,    // gönderilen/başarısız/işlenen - gerçek olay anına göre yeniden eskiye
        Upcoming,  // sıradaki (Pending, vadesi gelmemiş ya da yeni gelmiş) - en yakından uzağa
        Problems,  // başarısız + vadesi geçtiği halde gönderilmemiş (gecikmiş) bekleyen
        Cancelled,
    }

    public record SummaryResponse(
        int RecentCount, int UpcomingCount, int ProblemCount, int CancelledCount,
        int FailedCount, int OverdueCount, int SentLast7Days, int UpcomingNext7Days,
        DateTimeOffset? NextUpcomingAt, DateTimeOffset? LastUpcomingAt,
        int LessonReminderMinutesBefore, bool LessonRemindersEnabled, int LessonHorizonMonths,
        bool BeforeLessonReminderEnabled, bool SameDayReminderEnabled, TimeOnly SameDayReminderTime, TimeOnly WeekendReminderTime);

    // Worker birkaç saniyede bir döner, sessiz saate düşen job'ı da ScheduledAt'i ileri alarak
    // öteler (NotificationDispatcher A6). Pending bir satır ancak hem vadesi bu paydan fazla
    // geçmiş hem de o süredir hiç dokunulmamışsa takılmıştır (worker durmuş vb.). İkinci koşul
    // "Yeniden dene"yi korur: RetryManually ScheduledAt'i değiştirmez, yalnızca UpdatedAt'i
    // yeniler - onsuz yeniden denenen satır hemen "gecikti" görünürdü. Upcoming bunun tam tersidir;
    // ikisi birlikte her Pending satırı tam bir kez kapsar.
    public static readonly TimeSpan OverdueGrace = TimeSpan.FromMinutes(15);

    public static Expression<Func<NotificationJob, bool>> IsOverdue(DateTimeOffset now)
    {
        var cutoff = now - OverdueGrace;
        return j => j.Status == NotificationJobStatus.Pending && j.ScheduledAt < cutoff && j.UpdatedAt < cutoff;
    }

    public static Expression<Func<NotificationJob, bool>> IsUpcoming(DateTimeOffset now)
    {
        var cutoff = now - OverdueGrace;
        return j => j.Status == NotificationJobStatus.Pending && (j.ScheduledAt >= cutoff || j.UpdatedAt >= cutoff);
    }

    private static readonly NotificationJobStatus[] RecentStatuses =
        [NotificationJobStatus.Sent, NotificationJobStatus.Failed, NotificationJobStatus.Processing];

    private record LessonDisplay(Guid LessonId, string StudentName, string LessonType);

    // Meta'nın giden mesaj için webhook'la bildirdiği durum (sent/delivered/read/failed) -
    // job'ın "Gönderildi"si yalnızca Meta'nın mesajı kabul ettiğini söyler, telefona ulaştığını değil.
    private class DeliveryRow
    {
        public Guid JobId { get; set; }
        public string? Status { get; set; }
        public string? ErrorCode { get; set; }
        public string? ErrorTitle { get; set; }
        public string? ErrorDetails { get; set; }
        public DateTimeOffset ReceivedAt { get; set; }
    }

    private static int DeliveryRank(string? status) => status switch
    {
        "failed" => 4,
        "read" => 3,
        "delivered" => 2,
        "sent" => 1,
        _ => 0,
    };

    public static void MapNotifications(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/notifications").RequireAuthorization(AuthorizationPolicies.AdminOnly);
        group.MapGet("", ListAsync);
        group.MapGet("/summary", SummaryAsync);
        group.MapPost("/{jobId:guid}/retry", RetryAsync);
    }

    private static async Task<IResult> ListAsync(
        NotificationJobStatus? status, NotificationListView? view, int? page, int? pageSize, AbderaDbContext db, IClock clock)
    {
        var (normalizedPage, normalizedPageSize) = Pagination.Normalize(page, pageSize);
        var now = clock.UtcNow;

        var query = db.NotificationJobs.AsQueryable();
        if (status is { } s) query = query.Where(j => j.Status == s);

        IOrderedQueryable<NotificationJob> ordered;
        switch (view)
        {
            case NotificationListView.Recent:
                // Başarısız job'da SentAt yoktur; son durum değişikliği (UpdatedAt) olay anıdır.
                ordered = query
                    .Where(j => RecentStatuses.Contains(j.Status))
                    .OrderByDescending(j => j.SentAt ?? j.UpdatedAt).ThenBy(j => j.Id);
                break;
            case NotificationListView.Upcoming:
                ordered = query
                    .Where(IsUpcoming(now))
                    .OrderBy(j => j.ScheduledAt).ThenBy(j => j.Id);
                break;
            case NotificationListView.Problems:
                ordered = query
                    .Where(j => j.Status == NotificationJobStatus.Failed)
                    .Union(query.Where(IsOverdue(now)))
                    .OrderByDescending(j => j.SentAt ?? j.UpdatedAt).ThenBy(j => j.Id);
                break;
            case NotificationListView.Cancelled:
                ordered = query
                    .Where(j => j.Status == NotificationJobStatus.Cancelled)
                    .OrderByDescending(j => j.UpdatedAt).ThenBy(j => j.Id);
                break;
            default:
                // Ekranda görünen tek tarih "Planlanan" sütunu; liste de ona göre kesintisiz, yeniden
                // eskiye sıralanır (kullanıcı geri bildirimi: durum gruplarına göre sıralama, tarihin
                // 24 Eyl'den 7 Eki'ye atlamasına yol açıyordu). İptal edilenler en sonda kalır - aylar
                // sonrasına planlanmış iptal satırları başı doldurmasın.
                ordered = query
                    .OrderBy(j => j.Status == NotificationJobStatus.Cancelled ? 1 : 0)
                    .ThenByDescending(j => j.ScheduledAt)
                    .ThenBy(j => j.Id);
                break;
        }

        var totalCount = await ordered.CountAsync();
        var jobs = await ordered
            .Skip((normalizedPage - 1) * normalizedPageSize)
            .Take(normalizedPageSize)
            .ToListAsync();

        // Personel mesajları (AN) ekran içi satırı işaret eder: alıcının adı satırın sahibinden,
        // öğrenci/enstrüman satırın dersinden gelir. Telefonla eşleştirilmez - künyedeki ve
        // hesaptaki numaranın biçimi job'daki normalize numarayla aynı olmayabilir.
        var staffNotificationIds = jobs.Where(j => j.ReferenceType == "staff_notification").Select(j => j.ReferenceId).Distinct().ToList();
        var staffNotifications = await db.StaffNotifications.AsNoTracking()
            .Where(n => staffNotificationIds.Contains(n.Id))
            .Select(n => new { n.Id, n.UserId, n.ReferenceType, n.ReferenceId, n.Title })
            .ToDictionaryAsync(n => n.Id);

        // Öğretmene veli yanıtı dersi işaret eder; alıcı dersin öğretmenidir.
        var teacherAlertLessonIds = jobs.Where(j => j.Type == NotificationJobType.TeacherRsvpAlert && j.ReferenceType == "lesson").Select(j => j.ReferenceId).Distinct().ToList();
        var lessonTeacherNames = await db.Lessons.AsNoTracking()
            .Where(l => teacherAlertLessonIds.Contains(l.Id))
            .Join(db.Teachers, lesson => lesson.TeacherId, teacher => teacher.Id, (lesson, teacher) => new { lesson.Id, Name = teacher.FirstName + " " + teacher.LastName })
            .ToDictionaryAsync(row => row.Id, row => row.Name);

        var staffUserIds = staffNotifications.Values.Select(n => n.UserId).Distinct().ToList();
        var teacherNamesByUser = await db.Teachers.AsNoTracking()
            .Where(t => t.UserId != null && staffUserIds.Contains(t.UserId.Value))
            .Select(t => new { UserId = t.UserId!.Value, Name = t.FirstName + " " + t.LastName })
            .ToListAsync();
        var userNames = await db.Users.AsNoTracking()
            .Where(u => staffUserIds.Contains(u.Id))
            .Select(u => new { u.Id, u.DisplayName, u.Email })
            .ToListAsync();
        var staffNames = userNames.ToDictionary(
            u => u.Id,
            u => string.IsNullOrWhiteSpace(u.DisplayName) ? u.Email : u.DisplayName);
        foreach (var teacher in teacherNamesByUser) staffNames[teacher.UserId] = teacher.Name;

        var lessonIds = jobs.Where(j => j.ReferenceType == "lesson").Select(j => j.ReferenceId)
            .Concat(staffNotifications.Values.Where(n => n.ReferenceType == "lesson").Select(n => n.ReferenceId))
            .Distinct().ToList();
        var lessonDisplays = await db.Lessons
            .Where(l => lessonIds.Contains(l.Id))
            .Join(db.Students, lesson => lesson.StudentId, student => student.Id, (lesson, student) => new { lesson.Id, lesson.StudentId, StudentName = student.FirstName + " " + student.LastName, lesson.InstrumentId })
            .Join(db.Instruments, row => row.InstrumentId, instrument => instrument.Id, (row, instrument) => new LessonDisplay(row.Id, row.StudentName, instrument.Name))
            .ToDictionaryAsync(row => row.LessonId);

        // "Ders programı değişti" job'ları seriyi işaret eder; aynı öğrenci/enstrüman sütunu dolsun.
        var seriesIds = jobs.Where(j => j.ReferenceType == "lesson_series").Select(j => j.ReferenceId).Distinct().ToList();
        var seriesDisplays = await db.LessonSeries
            .Where(s => seriesIds.Contains(s.Id))
            .Join(db.Enrollments, series => series.EnrollmentId, enrollment => enrollment.Id, (series, enrollment) => new { series.Id, enrollment.StudentId, enrollment.InstrumentId })
            .Join(db.Students, row => row.StudentId, student => student.Id, (row, student) => new { row.Id, row.InstrumentId, StudentName = student.FirstName + " " + student.LastName })
            .Join(db.Instruments, row => row.InstrumentId, instrument => instrument.Id, (row, instrument) => new LessonDisplay(row.Id, row.StudentName, instrument.Name))
            .ToListAsync();
        foreach (var display in seriesDisplays) lessonDisplays[display.LessonId] = display;

        // Aidat hatırlatması aidatı işaret eder; satırda hangi öğrencinin aidatı olduğu görünsün.
        var receivableIds = jobs.Where(j => j.ReferenceType == "receivable").Select(j => j.ReferenceId).Distinct().ToList();
        var receivableStudents = await db.Receivables
            .Where(r => receivableIds.Contains(r.Id))
            .Join(db.Enrollments, receivable => receivable.EnrollmentId, enrollment => enrollment.Id, (receivable, enrollment) => new { receivable.Id, enrollment.StudentId })
            .Join(db.Students, row => row.StudentId, student => student.Id, (row, student) => new { row.Id, StudentName = student.FirstName + " " + student.LastName })
            .ToDictionaryAsync(row => row.Id, row => row.StudentName);

        var deliveries = await LoadDeliveriesAsync(db, jobs.Select(j => j.Id).ToArray());

        var recipientPhones = jobs.Select(j => j.RecipientPhoneNumber).Distinct().ToList();
        var guardianNames = await db.Guardians
            .Where(g => recipientPhones.Contains(g.PhoneNumber))
            .ToDictionaryAsync(g => g.PhoneNumber, g => g.FirstName + " " + g.LastName);

        return Results.Ok(new PagedResponse<NotificationJobResponse>(
            jobs.Select(job =>
            {
                staffNotifications.TryGetValue(job.ReferenceId, out var staffNotification);
                var lessonKey = staffNotification is { ReferenceType: "lesson" } ? staffNotification.ReferenceId : job.ReferenceId;
                lessonDisplays.TryGetValue(lessonKey, out var lesson);
                var recipientName = staffNotification is not null && staffNames.TryGetValue(staffNotification.UserId, out var staffName)
                    ? staffName
                    : lessonTeacherNames.GetValueOrDefault(job.ReferenceId);
                guardianNames.TryGetValue(job.RecipientPhoneNumber, out var guardianName);
                receivableStudents.TryGetValue(job.ReferenceId, out var receivableStudent);
                deliveries.TryGetValue(job.Id, out var delivery);
                return ToResponse(job, guardianName, lesson?.StudentName ?? receivableStudent, lesson?.LessonType) with
                {
                    DeliveryStatus = delivery?.Status,
                    DeliveryError = delivery is null ? null : DescribeDeliveryError(delivery),
                    DeliveryUpdatedAt = delivery?.ReceivedAt,
                    RecipientName = recipientName,
                    // Ders değişikliği mesajının ne söylediği (iptal / saat değişti / telafi).
                    Summary = job.Type == NotificationJobType.StaffLessonChange ? staffNotification?.Title : null,
                };
            }).ToList(), totalCount, normalizedPage, normalizedPageSize));
    }

    // Job -> whatsapp_messages.provider_message_id -> webhook statuses[].id. En ileri durum
    // seçilir (failed hepsini ezer); webhook sırası Meta'da garanti olmadığı için zaman değil sıra.
    private static async Task<Dictionary<Guid, DeliveryRow>> LoadDeliveriesAsync(AbderaDbContext db, Guid[] jobIds)
    {
        if (jobIds.Length == 0) return new Dictionary<Guid, DeliveryRow>();

        var rows = await db.Database.SqlQuery<DeliveryRow>($@"
            SELECT m.notification_job_id AS ""JobId"",
                   st->>'status' AS ""Status"",
                   st->'errors'->0->>'code' AS ""ErrorCode"",
                   st->'errors'->0->>'title' AS ""ErrorTitle"",
                   st->'errors'->0->'error_data'->>'details' AS ""ErrorDetails"",
                   e.received_at AS ""ReceivedAt""
            FROM whatsapp_messages m
            CROSS JOIN whatsapp_webhook_events e
            CROSS JOIN LATERAL jsonb_array_elements(
                COALESCE(e.payload_json->'entry'->0->'changes'->0->'value'->'statuses', '[]'::jsonb)) st
            WHERE m.notification_job_id = ANY({jobIds})
              AND m.provider_message_id IS NOT NULL
              AND st->>'id' = m.provider_message_id")
            .ToListAsync();

        return rows
            .GroupBy(row => row.JobId)
            .ToDictionary(
                group => group.Key,
                group => group.OrderByDescending(row => DeliveryRank(row.Status)).ThenByDescending(row => row.ReceivedAt).First());
    }

    private static string? DescribeDeliveryError(DeliveryRow row)
    {
        var parts = new[] { row.ErrorCode, row.ErrorTitle, row.ErrorDetails }.Where(x => !string.IsNullOrWhiteSpace(x)).ToList();
        return parts.Count == 0 ? null : string.Join(" - ", parts);
    }

    // Gönderim kayıtları sekmelerinin sayıları ve "neden bu kadar bekleyen var" açıklamasının
    // verisi: ders hatırlatmaları ders üretilirken (12 ay ileriye kadar) şimdiden sıraya konur.
    private static async Task<IResult> SummaryAsync(AbderaDbContext db, IClock clock, IConfiguration config)
    {
        var now = clock.UtcNow;
        var jobs = db.NotificationJobs.AsNoTracking();
        var upcoming = jobs.Where(IsUpcoming(now));

        var failed = await jobs.CountAsync(j => j.Status == NotificationJobStatus.Failed);
        var overdue = await jobs.CountAsync(IsOverdue(now));
        var weekAgo = now.AddDays(-7);
        var weekAhead = now.AddDays(7);

        var settings = await NotificationAutomationSettings.GetCurrentAsync(db);
        return Results.Ok(new SummaryResponse(
            RecentCount: await jobs.CountAsync(j => RecentStatuses.Contains(j.Status)),
            UpcomingCount: await upcoming.CountAsync(),
            ProblemCount: failed + overdue,
            CancelledCount: await jobs.CountAsync(j => j.Status == NotificationJobStatus.Cancelled),
            FailedCount: failed,
            OverdueCount: overdue,
            SentLast7Days: await jobs.CountAsync(j => j.Status == NotificationJobStatus.Sent && j.SentAt >= weekAgo),
            UpcomingNext7Days: await upcoming.CountAsync(j => j.ScheduledAt < weekAhead),
            NextUpcomingAt: await upcoming.MinAsync(j => (DateTimeOffset?)j.ScheduledAt),
            LastUpcomingAt: await upcoming.MaxAsync(j => (DateTimeOffset?)j.ScheduledAt),
            LessonReminderMinutesBefore: settings.LessonReminderMinutesBefore,
            LessonRemindersEnabled: settings.IsEnabled,
            LessonHorizonMonths: SeriesExtension.HorizonMonths(config),
            BeforeLessonReminderEnabled: settings.BeforeLessonReminderEnabled,
            SameDayReminderEnabled: settings.SameDayReminderEnabled,
            SameDayReminderTime: settings.SameDayReminderTime,
            WeekendReminderTime: settings.WeekendReminderTime));
    }

    private static async Task<IResult> RetryAsync(Guid jobId, AbderaDbContext db, IClock clock)
    {
        var job = await db.NotificationJobs.SingleOrDefaultAsync(j => j.Id == jobId)
            ?? throw new NotFoundException("Bildirim job'ı bulunamadı.");

        job.RetryManually(clock.UtcNow);
        await db.SaveChangesAsync();

        return Results.Ok(ToResponse(job, null, null, null));
    }

    private static NotificationJobResponse ToResponse(NotificationJob job, string? guardianName, string? studentName, string? lessonType) => new(
        job.Id, job.Type, job.RecipientPhoneNumber, job.ReferenceType, job.ReferenceId,
        job.ScheduledAt, job.Status, job.AttemptCount, job.LastError, job.SentAt, guardianName, studentName, lessonType,
        UpdatedAt: job.UpdatedAt);
}
