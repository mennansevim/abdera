using System.Text.Json;
using Abdera.Api.Modules.Auth.Domain;
using Abdera.Api.Modules.Messaging.Domain;
using Abdera.Api.Modules.Scheduling.Domain;
using Abdera.Api.Shared;
using Microsoft.EntityFrameworkCore;

namespace Abdera.Api.Modules.Scheduling.Features;

// Dersi ya da telafi hakkını değiştiren her yol bunu çağırır (iptal, taşıma, yer değiştirme, program
// değişikliği, yoklama, telafi planlama, hakkın geri alınması): talep o saate ya da o hakka aitti,
// karara ihtiyacı kalmaz. Taşınan derste veli yeni saat için yeniden isteyebilir. Değişiklikler yalnızca izlenir;
// SaveChanges çağıranın transaction'ındadır.
//
// Kilit sırası her yolda aynıdır: önce ders/telafi hakkı satırı, sonra talep satırı.
internal static class GuardianLessonRequestCloser
{
    public static async Task CloseForLessonsAsync(AbderaDbContext db, IReadOnlyCollection<Guid> lessonIds, DateTimeOffset now)
    {
        var ids = lessonIds.ToArray();
        await CloseAsync(db, await db.GuardianLessonRequests
            .FromSqlInterpolated($"SELECT * FROM guardian_lesson_requests WHERE status = 'Pending' AND lesson_id = ANY({ids}) FOR UPDATE")
            .ToListAsync(), now);
    }

    public static async Task CloseForCreditAsync(AbderaDbContext db, Guid creditId, DateTimeOffset now) =>
        await CloseAsync(db, await db.GuardianLessonRequests
            .FromSqlInterpolated($"SELECT * FROM guardian_lesson_requests WHERE status = 'Pending' AND makeup_credit_id = {creditId} FOR UPDATE")
            .ToListAsync(), now);

    private static async Task CloseAsync(AbderaDbContext db, List<GuardianLessonRequest> requests, DateTimeOffset now)
    {
        // Onay akışında talep bellekte zaten Approved'dur ama satırı henüz yazılmadığı için sorgu onu da döner.
        foreach (var request in requests.Where(item => item.Status == GuardianLessonRequestStatus.Pending))
        {
            request.Close(now);
            await ClearNotificationsAsync(db, request.Id, now);
            db.AuditLogs.Add(AuditLog.Record(
                null, "guardian_lesson_request.closed", nameof(GuardianLessonRequest), request.Id, now,
                afterJson: JsonSerializer.Serialize(new { request.StudentId, request.LessonId, request.MakeupCreditId })));
        }
    }

    // Sonuçlanan talep yöneticilerin zilinde okunmamış iş gibi durmasın.
    public static async Task ClearNotificationsAsync(AbderaDbContext db, Guid requestId, DateTimeOffset now)
    {
        var open = await db.StaffNotifications
            .Where(item => item.Type == StaffNotificationType.GuardianLessonRequest &&
                           item.ReferenceType == GuardianLessonRequests.ReferenceType &&
                           item.ReferenceId == requestId && item.ReadAt == null)
            .ToListAsync();
        foreach (var notification in open) notification.MarkRead(now);
    }
}
