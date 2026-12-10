using System.Globalization;
using Abdera.Api.Modules.Attendance.Domain;
using Abdera.Api.Modules.Auth.Domain;
using Abdera.Api.Modules.Messaging.Domain;
using Abdera.Api.Modules.Messaging.Features;
using Abdera.Api.Modules.People.Domain;
using Abdera.Api.Modules.Progress.Features;
using Abdera.Api.Modules.Scheduling.Domain;
using Abdera.Api.Shared;
using Microsoft.EntityFrameworkCore;

namespace Abdera.Api.Modules.Attendance.Features;

// docs/10-decisions.md AN - kullanıcı isteği: "yoklama mesajında Geldi Gelmedi butonları hazır
// olsun öğretmen işaretleyince sisteme işlesin." staff_attendance_check şablonundaki butona
// basılınca webhook buraya gelir.
//
// Güvenlik iki katmanlı: imza (WhatsApp__PayloadSigningKey) ders id'sini ve seçimi bağlar; gönderen
// numara ise o dersin öğretmenine ya da aktif bir yöneticiye ait olmalı - aksi hâlde imzalı bir
// mesajı ileten başka biri yoklama yazabilirdi.
//
// Yoklama zaten girilmişse buton onu DEĞİŞTİRMEZ: soru eski bir mesajda kalmış olabilir ve
// uygulamadan girilen daha yeni bir kararı sessizce ezmemeli. Düzeltme uygulamadan yapılır.
internal static class StaffAttendanceButton
{
    // Butonla açılan yoklamanın audit eylemi. WhatsAppLessonNote (AN10) Geldi'den sonra yazılan
    // yorumun hangi derse ait olduğunu bu satırlardan bulur - adı değişirse o da değişmeli.
    public const string MarkedAuditAction = "lesson.attendance_marked_via_whatsapp";

    /// <returns>Payload bir yoklama butonuysa (işlensin ya da yanıtla reddedilsin) true; değilse
    /// false - çağıran veli akışına devam eder.</returns>
    public static async Task<bool> TryHandleAsync(
        string buttonPayload, string fromPhoneNumber, AbderaDbContext db, IClock clock, IConfiguration config,
        IStaffNotifier notifier, IWhatsAppClient whatsAppClient)
    {
        var signingKey = config["WhatsApp:PayloadSigningKey"] ?? "";
        if (!RsvpButtonPayload.TryVerify(buttonPayload, signingKey, out var action, out var lessonId) ||
            !AttendanceButtonPayload.IsAttendanceAction(action))
            return false;

        var lesson = await db.Lessons.SingleOrDefaultAsync(item => item.Id == lessonId);
        var actor = lesson is null ? null : await ResolveActorAsync(db, lesson.TeacherId, fromPhoneNumber);
        if (lesson is null || actor is not { } resolved)
            // Webhook olayı FAILED + bu nedenle kaydedilir; numaraya yanıt verilmez (personel değil).
            throw new InvalidOperationException("Yoklama butonu dersin öğretmenine ya da bir yöneticiye ait olmayan numaradan geldi.");
        var (actorUserId, isLessonTeacher) = resolved;

        var status = action == AttendanceButtonPayload.PresentAction ? AttendanceStatus.Present : AttendanceStatus.Absent;
        var lessonLabel = await LessonLabelAsync(db, clock, lesson);

        string reply;
        if (lesson.Status is LessonStatus.Cancelled or LessonStatus.Rescheduled)
        {
            reply = $"{lessonLabel} dersi iptal edilmiş ya da taşınmış; yoklama işlenmedi.";
        }
        else if (lesson.StartAt > clock.UtcNow)
        {
            reply = $"{lessonLabel} dersi henüz başlamadı; yoklama işlenmedi.";
        }
        else if (await db.LessonAttendances.AsNoTracking().SingleOrDefaultAsync(item => item.LessonId == lesson.Id) is { } existing)
        {
            reply = existing.Status == status
                ? $"{lessonLabel} dersi zaten {Label(status)} olarak işli."
                : $"{lessonLabel} dersinin yoklaması daha önce {Label(existing.Status)} olarak girilmiş. Değiştirmek için Abdera'yı kullanın.";
        }
        else
        {
            await AttendanceRecorder.RecordAsync(
                db, clock, config, notifier, lesson, status, note: null, actorUserId,
                createdAuditAction: MarkedAuditAction);
            reply = $"✅ {lessonLabel} dersi {Label(status)} olarak işlendi.";
            // AN10: Geldi'den sonra yazılan metin o dersin notuna işlenir. Ders notunu yalnızca
            // öğretmen yazar (docs/04-permissions.md) - yöneticinin bastığı butonda davet yok.
            if (status == AttendanceStatus.Present && isLessonTeacher)
                reply += "\n\n" + WhatsAppLessonNote.InvitationLine;
        }

        // Teyit en iyi çabadır: yoklama zaten kaydedildi, yanıtın gitmemesi onu geri almaz.
        await whatsAppClient.SendFreeTextAsync(fromPhoneNumber, reply);
        return true;
    }

    // Önce dersin öğretmeni (aynı numara hem öğretmen hem yönetici hesabında olabilir - okul
    // sahibi; yoklama öğretmen hesabına yazılır), sonra aktif yönetici.
    private static async Task<(Guid UserId, bool IsLessonTeacher)?> ResolveActorAsync(
        AbderaDbContext db, Guid lessonTeacherId, string phoneNumber)
    {
        var teacher = await db.Teachers.AsNoTracking()
            .Where(item => item.Id == lessonTeacherId && item.PhoneNumber == phoneNumber && item.Status == TeacherStatus.Active)
            .Select(item => new { item.UserId })
            .SingleOrDefaultAsync();
        if (teacher?.UserId is { } teacherUserId) return (teacherUserId, true);

        var adminId = await db.Users.AsNoTracking()
            .Where(user => user.PhoneNumber == phoneNumber && user.IsActive && user.Role == UserRole.Admin)
            .Select(user => (Guid?)user.Id)
            .FirstOrDefaultAsync();
        // Giriş hesabı olmayan öğretmene yoklama sorusu hiç gitmez (soru zil satırına bağlı).
        return adminId is { } id ? (id, false) : null;
    }

    // Personele görünen ders etiketi ("Ada Yılmaz · 9 Aralık Salı 15:00") - WhatsAppLessonNote da kullanır.
    internal static async Task<string> LessonLabelAsync(AbderaDbContext db, IClock clock, Lesson lesson)
    {
        var studentName = await db.Students.AsNoTracking()
            .Where(student => student.Id == lesson.StudentId)
            .Select(student => student.FirstName + " " + student.LastName)
            .SingleOrDefaultAsync() ?? "Öğrenci";
        // Personele görünen metin: tr-TR (CLAUDE.md - Dockerfile icu-data-full).
        var when = clock.ToSchoolLocal(lesson.StartAt).ToString("d MMMM dddd HH:mm", CultureInfo.GetCultureInfo("tr-TR"));
        return $"{studentName} · {when}";
    }

    private static string Label(AttendanceStatus status) => status switch
    {
        AttendanceStatus.Present => "Geldi",
        AttendanceStatus.Absent => "Gelmedi",
        AttendanceStatus.Excused => "Mazeretli",
        _ => status.ToString(),
    };
}
