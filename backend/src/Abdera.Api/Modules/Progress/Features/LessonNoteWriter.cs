using System.Text.Json;
using Abdera.Api.Modules.Attendance.Features;
using Abdera.Api.Modules.Auth.Domain;
using Abdera.Api.Modules.Billing.Infrastructure;
using Abdera.Api.Modules.Messaging.Features;
using Abdera.Api.Modules.Progress.Domain;
using Abdera.Api.Modules.Progress.Infrastructure;
using Abdera.Api.Modules.Scheduling.Domain;
using Abdera.Api.Modules.Scheduling.Infrastructure;
using Abdera.Api.Shared;

namespace Abdera.Api.Modules.Progress.Features;

// Ders notu yazmanın ortak yolu: uygulamadaki not formu (LessonNotes) ve öğretmenin Geldi'den sonra
// WhatsApp'tan yazdığı yorum (WhatsAppLessonNote, docs/10-decisions.md AN10) aynı adımları aynı
// sırayla atar - audit, yoklama girilmemişse "geldi", kayıt, dönem kartı tahakkuku, zildeki
// "not bekleyen dersler" hatırlatmasının yenilenmesi.
//
// SaveChanges ÇAĞIRIR: hatırlatma sorgusu kaydedilmiş notu görmeli. Çağıranın aynı DbContext'te
// bekleyen değişiklikleri de bu kayda girer.
internal static class LessonNoteWriter
{
    public static async Task WriteAsync(
        AbderaDbContext db, IClock clock, IStaffNotifier notifier, Lesson lesson, LessonNote note,
        Guid actorUserId, string auditAction)
    {
        // Not ile yoklama aynı anda kaydedilebilir; otomatik "geldi" o yoklamayla çakışmasın.
        await using var transaction = await LessonRowLock.AcquireAsync(db, lesson);
        db.LessonNotes.Add(note);
        db.AuditLogs.Add(AuditLog.Record(
            actorUserId,
            auditAction,
            nameof(LessonNote),
            note.Id,
            clock.UtcNow,
            afterJson: JsonSerializer.Serialize(new
            {
                note.LessonId,
                note.TeacherId,
                HasRawNote = note.Note is not null,
                HasPiece = note.PieceTitle is not null,
                note.PieceDifficulty,
            })));
        // Not yazılan derse öğrenci gelmiştir: yoklama hiç girilmediyse "geldi" olarak aynı
        // kayıtla işlenir ve zildeki "öğrenci geldi mi?" sorusu kapanır.
        var markedPresent = await AttendanceFromNote.MarkPresentIfUnmarkedAsync(db, clock, notifier, lesson, actorUserId);
        await db.SaveChangesAsync();
        // Otomatik "geldi" de yoklama kartının bir satırını doldurur (dönem aidatı, BillingCycle).
        if (markedPresent)
            await CycleReceivableAccruer.SyncForLessonAsync(db, clock, lesson, actorUserId);

        // Zildeki hatırlatma hemen güncellenir: yazılan ders listeden düşer, son eksik de
        // yazıldıysa kapanır (not önce kaydedilmeli ki "bekleyen ders" sorgusu onu görsün).
        if (await LessonNoteReminderJob.RefreshForTeacherAsync(db, clock, notifier, lesson.TeacherId))
            await db.SaveChangesAsync();
        if (transaction is not null) await transaction.CommitAsync();
    }
}
