using Abdera.Api.Modules.Messaging.Domain;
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
        string? DeliveryStatus = null, string? DeliveryError = null, DateTimeOffset? DeliveryUpdatedAt = null);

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
        group.MapPost("/{jobId:guid}/retry", RetryAsync);
    }

    private static async Task<IResult> ListAsync(NotificationJobStatus? status, int? page, int? pageSize, AbderaDbContext db)
    {
        var (normalizedPage, normalizedPageSize) = Pagination.Normalize(page, pageSize);

        var query = db.NotificationJobs.AsQueryable();
        if (status is { } s) query = query.Where(j => j.Status == s);

        var totalCount = await query.CountAsync();
        // Ekranda görünen tek tarih "Planlanan" sütunu; liste de ona göre kesintisiz, yeniden
        // eskiye sıralanır (kullanıcı geri bildirimi: durum gruplarına göre sıralama, tarihin
        // 24 Eyl'den 7 Eki'ye atlamasına yol açıyordu). İptal edilenler en sonda kalır - aylar
        // sonrasına planlanmış iptal satırları başı doldurmasın.
        var jobs = await query
            .OrderBy(j => j.Status == NotificationJobStatus.Cancelled ? 1 : 0)
            .ThenByDescending(j => j.ScheduledAt)
            .ThenBy(j => j.Id)
            .Skip((normalizedPage - 1) * normalizedPageSize)
            .Take(normalizedPageSize)
            .ToListAsync();

        var lessonIds = jobs.Where(j => j.ReferenceType == "lesson").Select(j => j.ReferenceId).Distinct().ToList();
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
                lessonDisplays.TryGetValue(job.ReferenceId, out var lesson);
                guardianNames.TryGetValue(job.RecipientPhoneNumber, out var guardianName);
                receivableStudents.TryGetValue(job.ReferenceId, out var receivableStudent);
                deliveries.TryGetValue(job.Id, out var delivery);
                return ToResponse(job, guardianName, lesson?.StudentName ?? receivableStudent, lesson?.LessonType) with
                {
                    DeliveryStatus = delivery?.Status,
                    DeliveryError = delivery is null ? null : DescribeDeliveryError(delivery),
                    DeliveryUpdatedAt = delivery?.ReceivedAt,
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
        job.ScheduledAt, job.Status, job.AttemptCount, job.LastError, job.SentAt, guardianName, studentName, lessonType);
}
