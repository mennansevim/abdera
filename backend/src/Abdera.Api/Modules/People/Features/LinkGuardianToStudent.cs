using System.Security.Claims;
using Abdera.Api.Modules.Messaging.Features;
using Abdera.Api.Modules.People.Domain;
using Abdera.Api.Shared;
using Microsoft.EntityFrameworkCore;

namespace Abdera.Api.Modules.People.Features;

// docs/07-api.md'de açıkça listelenmemiş ama People modülünün temel ilişkisi bu olmadan
// kurulamaz - bir öğrenci ile veliyi ilişkilendirir (docs/03-erd.md student_guardians).
public static class LinkGuardianToStudent
{
    public record Request(Guid GuardianId, string? Relationship, bool IsPrimary);
    // Yakınlık veliye değil bağa aittir: aynı kişi bir öğrencinin annesi, ötekinin teyzesi olabilir.
    public record UpdateRequest(string? Relationship);
    public record StudentGuardianResponse(Guid StudentId, Guid GuardianId, string? Relationship, bool IsPrimary);

    public static void MapLinkGuardianToStudent(this IEndpointRouteBuilder app)
    {
        // Öğretmen kendi öğrencisinin velisini bağlayabilir ve görebilir (J1) -
        // kapsam handler içinde PeopleAuthorization ile doğrulanır.
        app.MapPost("/api/students/{studentId:guid}/guardians", HandleAsync)
            .RequireAuthorization(AuthorizationPolicies.TeacherOrAdmin);

        app.MapPatch("/api/students/{studentId:guid}/guardians/{guardianId:guid}", UpdateAsync)
            .RequireAuthorization(AuthorizationPolicies.TeacherOrAdmin);

        app.MapGet("/api/students/{studentId:guid}/guardians", ListAsync)
            .RequireAuthorization(AuthorizationPolicies.TeacherOrAdmin);
    }

    private static async Task<IResult> HandleAsync(
        Guid studentId, Request request, ClaimsPrincipal principal, AbderaDbContext db,
        INotificationScheduler scheduler)
    {
        await PeopleAuthorization.EnsureStudentAccessAsync(studentId, principal, db);

        if (!await db.Students.AnyAsync(s => s.Id == studentId))
            throw new NotFoundException("Öğrenci bulunamadı.");
        if (!await db.Guardians.AnyAsync(g => g.Id == request.GuardianId))
            throw new NotFoundException("Veli bulunamadı.");
        if (await db.StudentGuardians.AnyAsync(sg => sg.StudentId == studentId && sg.GuardianId == request.GuardianId))
            throw new ConflictException("Bu veli zaten bu öğrenciyle ilişkilendirilmiş.");

        var link = StudentGuardian.Create(studentId, request.GuardianId, request.Relationship, request.IsPrimary);
        db.StudentGuardians.Add(link);
        await db.SaveChangesAsync();

        // Öğrencinin takvimdeki dersleri veliden önce açılmış olabilir. Yeni velinin onayı açık doğduğu
        // için (BJ) hatırlatmaları kuracak bir "kutu açıldı" anı yoktur; burada kurulur. Bağ önce
        // kaydedilir, çünkü birincil veli veritabanından okunur.
        await scheduler.ScheduleUpcomingLessonRemindersAsync(request.GuardianId);
        await db.SaveChangesAsync();

        return Results.Created(
            $"/api/students/{studentId}/guardians",
            new StudentGuardianResponse(studentId, request.GuardianId, link.Relationship, link.IsPrimary));
    }

    private static async Task<IResult> UpdateAsync(
        Guid studentId, Guid guardianId, UpdateRequest request, ClaimsPrincipal principal, AbderaDbContext db)
    {
        await PeopleAuthorization.EnsureStudentAccessAsync(studentId, principal, db);

        var link = await db.StudentGuardians
            .SingleOrDefaultAsync(sg => sg.StudentId == studentId && sg.GuardianId == guardianId)
            ?? throw new NotFoundException("Bu veli bu öğrenciye bağlı değil.");

        link.ChangeRelationship(request.Relationship);
        await db.SaveChangesAsync();

        return Results.Ok(new StudentGuardianResponse(studentId, guardianId, link.Relationship, link.IsPrimary));
    }

    private static async Task<IResult> ListAsync(Guid studentId, ClaimsPrincipal principal, AbderaDbContext db)
    {
        await PeopleAuthorization.EnsureStudentAccessAsync(studentId, principal, db);

        var guardians = await db.StudentGuardians
            .Where(sg => sg.StudentId == studentId)
            .Join(db.Guardians, sg => sg.GuardianId, g => g.Id, (sg, g) =>
                new { g.Id, g.FirstName, g.LastName, g.PhoneNumber, sg.Relationship, sg.IsPrimary, g.NotificationConsent })
            .ToListAsync();

        return Results.Ok(guardians);
    }
}
