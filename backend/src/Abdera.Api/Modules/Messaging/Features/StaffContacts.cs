using Abdera.Api.Modules.Auth.Domain;
using Abdera.Api.Modules.Messaging.Domain;
using Abdera.Api.Modules.People.Domain;
using Abdera.Api.Shared;
using Microsoft.EntityFrameworkCore;

namespace Abdera.Api.Modules.Messaging.Features;

// Personelin WhatsApp numarası ve kanal tercihleri - docs/10-decisions.md AN. Numaranın iki
// kaynağı var: öğretmen hesabında künyedeki teachers.phone_number (AK2, yönetici girer),
// yönetici hesabında users.phone_number (kendisi Bildirimlerim ekranından girer). "Bu numara
// personele mi ait" sorusu (onay kapısı, dispatcher, webhook) yalnızca buradan cevaplanır.
public static class StaffContacts
{
    public record Recipient(Guid UserId, UserRole Role, string? PhoneNumber);

    public static async Task<Recipient?> ResolveAsync(AbderaDbContext db, Guid userId)
    {
        var user = await db.Users.AsNoTracking()
            .Where(item => item.Id == userId && item.IsActive)
            .Select(item => new { item.Id, item.Role, item.PhoneNumber })
            .SingleOrDefaultAsync();
        if (user is null) return null;

        if (user.Role == UserRole.Admin) return new Recipient(user.Id, user.Role, user.PhoneNumber);

        var teacherPhone = await db.Teachers.AsNoTracking()
            .Where(teacher => teacher.UserId == userId && teacher.Status == TeacherStatus.Active)
            .Select(teacher => teacher.PhoneNumber)
            .SingleOrDefaultAsync();
        return new Recipient(user.Id, user.Role, teacherPhone);
    }

    public static async Task<bool> IsActiveStaffPhoneAsync(AbderaDbContext db, string phoneNumber, CancellationToken cancellationToken = default) =>
        await db.Teachers.AsNoTracking().AnyAsync(
            teacher => teacher.PhoneNumber == phoneNumber && teacher.Status == TeacherStatus.Active, cancellationToken) ||
        await db.Users.AsNoTracking().AnyAsync(
            user => user.PhoneNumber == phoneNumber && user.IsActive && user.Role == UserRole.Admin, cancellationToken);

    public static async Task<bool> WantsWhatsAppAsync(AbderaDbContext db, Guid userId, UserRole role, StaffAlertTopic topic)
    {
        // Rolün alamadığı başlıkta eski bir tercih satırı da açamaz (AN9: yöneticiye yoklama sorusu).
        if (!StaffAlertTopics.Reaches(role, topic)) return false;
        var preference = await FindAsync(db, userId, topic);
        return preference?.WhatsAppEnabled ?? StaffAlertTopics.DefaultWhatsApp(role, topic);
    }

    public static async Task<bool> WantsEmailAsync(AbderaDbContext db, Guid userId, StaffAlertTopic topic)
    {
        var preference = await FindAsync(db, userId, topic);
        return preference?.EmailEnabled ?? StaffAlertTopics.DefaultEmail(topic);
    }

    // Giriş hesabı olmayan öğretmen (Teacher.UserId null) tercih yapamaz - varsayılan geçerli.
    public static async Task<bool> TeacherWantsWhatsAppAsync(AbderaDbContext db, Guid teacherId, StaffAlertTopic topic)
    {
        var userId = await db.Teachers.AsNoTracking()
            .Where(teacher => teacher.Id == teacherId)
            .Select(teacher => teacher.UserId)
            .SingleOrDefaultAsync();
        return userId is not { } id || await WantsWhatsAppAsync(db, id, UserRole.Teacher, topic);
    }

    private static Task<StaffNotificationPreference?> FindAsync(AbderaDbContext db, Guid userId, StaffAlertTopic topic) =>
        db.StaffNotificationPreferences.AsNoTracking()
            .SingleOrDefaultAsync(preference => preference.UserId == userId && preference.Topic == topic);
}
