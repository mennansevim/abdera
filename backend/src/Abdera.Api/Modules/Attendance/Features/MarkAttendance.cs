using System.Security.Claims;
using Abdera.Api.Modules.Attendance.Domain;
using Abdera.Api.Modules.Attendance.Infrastructure;
using Abdera.Api.Modules.Auth.Domain;
using Abdera.Api.Modules.Billing.Features;
using Abdera.Api.Modules.Billing.Infrastructure;
using Abdera.Api.Modules.Messaging.Domain;
using Abdera.Api.Modules.Messaging.Features;
using Abdera.Api.Shared;
using Microsoft.EntityFrameworkCore;

namespace Abdera.Api.Modules.Attendance.Features;

// docs/07-api.md POST /api/lessons/{lessonId}/attendance. docs/04-permissions.md: Teacher
// yalnızca kendi dersi, Admin override edebilir ama audit'e düşer. docs/05-state-models.md:
// kayıt tek yönlü - ilk girişte oluşur, sonrasında düzeltme olarak güncellenir.
public static class MarkAttendance
{
    public record MarkRequest(AttendanceStatus Status, string? Note);
    public record AttendanceResponse(Guid Id, Guid LessonId, AttendanceStatus Status, Guid MarkedByTeacherId, DateTimeOffset MarkedAt, string? Note);

    public static void MapMarkAttendance(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/lessons/{lessonId:guid}/attendance", GetAsync).RequireAuthorization(AuthorizationPolicies.TeacherOrAdmin);
        app.MapPost("/api/lessons/{lessonId:guid}/attendance", MarkAsync).RequireAuthorization(AuthorizationPolicies.TeacherOrAdmin);
    }

    private static async Task<IResult> GetAsync(Guid lessonId, ClaimsPrincipal principal, AbderaDbContext db)
    {
        var lesson = await db.Lessons.SingleOrDefaultAsync(l => l.Id == lessonId)
            ?? throw new NotFoundException("Ders bulunamadı.");
        await EnsureTeacherOwnsLessonAsync(lesson.TeacherId, principal, db);

        var attendance = await db.LessonAttendances.SingleOrDefaultAsync(a => a.LessonId == lessonId);
        return attendance is null ? Results.NotFound() : Results.Ok(ToResponse(attendance));
    }

    private static async Task<IResult> MarkAsync(
        Guid lessonId, MarkRequest request, ClaimsPrincipal principal, AbderaDbContext db, IClock clock, IConfiguration config, IStaffNotifier notifier)
    {
        var lesson = await db.Lessons.SingleOrDefaultAsync(l => l.Id == lessonId)
            ?? throw new NotFoundException("Ders bulunamadı.");

        var isAdmin = AuthContext.IsAdmin(principal);
        await EnsureTeacherOwnsLessonAsync(lesson.TeacherId, principal, db);

        // docs/10-decisions.md AN11 - kullanıcı isteği: "öğrenci yorumunu zorunlu kıl, öğretmenler yorum
        // yazmak zorundalar kaydetmek için" (Geldi seçilince). Öğretmen bir derse Geldi yazarken yorum
        // boş olamaz; derse daha önce ders notu yazılmışsa o yorum sayılır. Yöneticinin düzeltmesi ve
        // WhatsApp düğmesi (yorum Geldi'den sonra yazılır, AN10) bu uçtan geçmez/muaf.
        if (!isAdmin && request.Status == AttendanceStatus.Present && string.IsNullOrWhiteSpace(request.Note))
        {
            var alreadyPresent = await db.LessonAttendances.AnyAsync(a => a.LessonId == lessonId && a.Status == AttendanceStatus.Present);
            var hasNote = await db.LessonNotes.AnyAsync(n => n.LessonId == lessonId && n.Note != null);
            if (!alreadyPresent && !hasNote)
                throw new ValidationFailedException(new Dictionary<string, string[]>
                {
                    ["note"] = ["Geldi olarak kaydetmek için öğrenci hakkında yorum yazmalısın."],
                });
        }

        var actorUserId = AuthContext.GetUserId(principal);
        var outcome = await AttendanceRecorder.RecordAsync(
            db, clock, config, notifier, lesson, request.Status, request.Note, actorUserId,
            createdAuditAction: isAdmin ? "lesson.attendance_marked_by_admin" : null);

        return outcome.Created
            ? Results.Created($"/api/lessons/{lessonId}/attendance", ToResponse(outcome.Attendance))
            : Results.Ok(ToResponse(outcome.Attendance));
    }

    private static async Task EnsureTeacherOwnsLessonAsync(Guid lessonTeacherId, ClaimsPrincipal principal, AbderaDbContext db)
    {
        var teacherScope = await AuthContext.ResolveTeacherScopeAsync(principal, db);
        if (teacherScope is { } teacherId && teacherId != lessonTeacherId)
        {
            throw new ForbiddenException("Bu ders size atanmamış.");
        }
    }

    private static AttendanceResponse ToResponse(LessonAttendance a) =>
        new(a.Id, a.LessonId, a.Status, a.MarkedByTeacherId, a.MarkedAt, a.Note);
}
