using Abdera.Api.Modules.Attendance.Domain;
using Abdera.Api.Modules.Attendance.Features;
using Abdera.Api.Modules.Messaging.Domain;
using Abdera.Api.Modules.Messaging.Features;
using Abdera.Api.Modules.People.Domain;
using Abdera.Api.Modules.Progress.Domain;
using Abdera.Api.Modules.Scheduling.Domain;
using Abdera.Api.Shared;
using Microsoft.EntityFrameworkCore;

namespace Abdera.Api.Modules.Progress.Features;

// docs/10-decisions.md AN10 - kullanıcı isteği: "yoklama alınsın, Geldi desin sonra da öğrenci ile
// ilgili yorumunu yazsın bu da sisteme işlensin". Öğretmen yoklama sorusundaki Geldi'ye bastıktan
// sonra aynı numaradan yazdığı metin, o dersin ders notuna (lesson_notes.note) yeni bir satır olarak
// işlenir. Velinin göreceği yoruma (ParentComment) gitmez - o, öğretmenin onayladığı ayrı bir akış.
//
// Hangi ders? Ayrı bir "bekleyen yorum" tablosu yok: son NoteWindow içinde bu öğretmenin WhatsApp
// düğmesiyle Geldi olarak işlediği dersler audit_log'dan bulunur (StaffAttendanceButton.MarkedAuditAction;
// yoklama hâlâ Geldi, ders iptal edilmemiş/taşınmamış). Tek ders varsa not ona yazılır. Birden fazlaysa
// (art arda iki derse Geldi) tahmin edilmez, öğretmene Abdera'dan girmesi söylenir. Hiç yoksa çağıran
// eski akışa devam eder ("yazılı yanıt işlenmez").
//
// Yalnızca dersin kendi öğretmeni: yönetici numarasından gelen metin not olmaz (ders notunu yalnızca
// öğretmen yazar - docs/04-permissions.md). Her mesaj ayrı bir not satırıdır; notlar güncellenmez.
internal static class WhatsAppLessonNote
{
    public static readonly TimeSpan NoteWindow = TimeSpan.FromHours(1);

    public const string AuditAction = "lesson_note.created_via_whatsapp";

    // Geldi teyidine eklenen davet (StaffAttendanceButton). Süre NoteWindow ile aynı olmalı.
    public const string InvitationLine =
        "📝 Öğrenci hakkında yorumunuz varsa 1 saat içinde bu sohbete yazın; ders notuna işlenir.";

    public record Outcome(bool Recorded, string? FailureReason);

    /// <returns>null: bu numaranın açık bir yorum penceresi yok, çağıran normal akışa devam eder.
    /// Değilse mesaj burada sonuçlandı (not yazıldı ya da neden yazılmadığı yanıtlandı).</returns>
    public static async Task<Outcome?> TryHandleAsync(
        string body, string fromPhoneNumber, AbderaDbContext db, IClock clock, IStaffNotifier notifier,
        IWhatsAppClient whatsAppClient)
    {
        var text = body.Trim();
        if (text.Length == 0) return null;
        // Bildirim durdurma kelimeleri not olmaz: numara bir veliye de aitse onun akışına düşmeli.
        if (text.ToLowerInvariant() is "dur" or "iptal" or "stop") return null;

        var since = clock.UtcNow - NoteWindow;
        var candidates = await (
                from audit in db.AuditLogs
                join attendance in db.LessonAttendances on audit.EntityId equals attendance.Id
                join lesson in db.Lessons on attendance.LessonId equals lesson.Id
                join teacher in db.Teachers on lesson.TeacherId equals teacher.Id
                where audit.Action == StaffAttendanceButton.MarkedAuditAction
                    && audit.CreatedAt >= since
                    && teacher.UserId != null
                    && audit.ActorUserId == teacher.UserId
                    && teacher.PhoneNumber == fromPhoneNumber
                    && teacher.Status == TeacherStatus.Active
                    && attendance.Status == AttendanceStatus.Present
                    && lesson.Status != LessonStatus.Cancelled
                    && lesson.Status != LessonStatus.Rescheduled
                select new { LessonId = lesson.Id, ActorUserId = teacher.UserId!.Value })
            .Distinct()
            .ToListAsync();

        if (candidates.Count == 0) return null;

        if (candidates.Count > 1)
        {
            var labels = new List<string>();
            foreach (var candidate in candidates)
            {
                var candidateLesson = await db.Lessons.AsNoTracking().SingleAsync(item => item.Id == candidate.LessonId);
                labels.Add(await StaffAttendanceButton.LessonLabelAsync(db, clock, candidateLesson));
            }

            await whatsAppClient.SendFreeTextAsync(fromPhoneNumber,
                $"Son 1 saatte birden fazla dersi Geldi olarak işlediniz ({string.Join("; ", labels)}). " +
                "Yorumun hangi derse ait olduğunu bilemediğim için kaydetmedim; lütfen Abdera'dan ders notu olarak ekleyin.");
            return new Outcome(false, "Yorum birden fazla derse uyuyor; ders notu yazılmadı.");
        }

        var match = candidates[0];
        var target = await db.Lessons.SingleAsync(item => item.Id == match.LessonId);
        var note = LessonNote.Create(
            target.Id, target.TeacherId, practiced: null, note: text, homework: null, nextGoal: null,
            pieceTitle: null, pieceDifficulty: null, clock.UtcNow);
        await LessonNoteWriter.WriteAsync(db, clock, notifier, target, note, match.ActorUserId, AuditAction);

        // Teyit en iyi çabadır: not zaten kaydedildi, yanıtın gitmemesi onu geri almaz.
        var label = await StaffAttendanceButton.LessonLabelAsync(db, clock, target);
        await whatsAppClient.SendFreeTextAsync(fromPhoneNumber, $"✅ Not eklendi: {label}");
        return new Outcome(true, null);
    }
}
