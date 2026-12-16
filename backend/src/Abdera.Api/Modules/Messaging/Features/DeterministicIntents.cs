using Abdera.Api.Modules.Billing.Domain;
using Abdera.Api.Modules.Billing.Features;
using Abdera.Api.Modules.People.Domain;
using Abdera.Api.Modules.Scheduling.Domain;
using Abdera.Api.Shared;
using Microsoft.EntityFrameworkCore;

namespace Abdera.Api.Modules.Messaging.Features;

// docs/00-master-prompt.md: "The first version should support a small set of deterministic
// intents: ders, aidat, telafi, okula yaz." Bir veli birden fazla öğrenciye bağlıysa
// deterministik olarak ilk (StudentGuardian.IsPrimary öncelikli) öğrenciyi baz alır -
// MVP'de öğrenci seçtirme akışı yok (over-engineering'den kaçınma).
public static class DeterministicIntents
{
    // Tanınmayan mesaja (selam, "test", soru) sessiz kalmak veliye "sistem çalışmıyor" dedirtiyordu
    // (gerçek bir canlı test: "Test"/"Q" yazılan mesajlar işlendi ama cevapsız kaldı). Artık
    // mesajın alındığı teyit edilir ve kullanılabilecek komutlar listelenir.
    public const string HelpText =
        "Mesajınızı aldık, okul yönetimi görecek.\n" +
        "Hızlı bilgi için şunlardan birini yazabilirsiniz:\n" +
        "• ders - sonraki dersiniz\n" +
        "• aidat - aidat durumunuz\n" +
        "• telafi - telafi haklarınız\n" +
        "• dur - WhatsApp bildirimlerini kapatır";

    public static async Task<string> ResolveAsync(string normalizedText, Guardian guardian, AbderaDbContext db, IClock clock)
    {
        // "Ders?", "aidat." gibi noktalamalı yazımlar da komut sayılır.
        var command = normalizedText.Trim().TrimEnd('.', '!', '?', ',');
        return command switch
        {
            "ders" => await ResolveNextLessonAsync(guardian, db, clock),
            "aidat" => await ResolveDuesAsync(guardian, db, clock),
            "telafi" => await ResolveMakeupCreditsAsync(guardian, db, clock),
            "okula yaz" => "Mesajınızı aldık, okul yönetimine iletildi.",
            _ => HelpText,
        };
    }

    private static async Task<Guid?> ResolveStudentIdAsync(Guardian guardian, AbderaDbContext db)
    {
        return await db.StudentGuardians
            .Where(sg => sg.GuardianId == guardian.Id)
            .OrderByDescending(sg => sg.IsPrimary)
            .ThenBy(sg => sg.StudentId)
            .Select(sg => (Guid?)sg.StudentId)
            .FirstOrDefaultAsync();
    }

    private static async Task<string> ResolveNextLessonAsync(Guardian guardian, AbderaDbContext db, IClock clock)
    {
        var studentId = await ResolveStudentIdAsync(guardian, db);
        if (studentId is null) return "Kayıtlı bir öğrenci bulamadık.";

        var now = clock.UtcNow;
        var next = await db.Lessons
            .Where(l => l.StudentId == studentId && l.StartAt > now &&
                        (l.Status == LessonStatus.Normal || l.Status == LessonStatus.Makeup))
            .OrderBy(l => l.StartAt)
            .Join(db.Students, l => l.StudentId, s => s.Id, (l, s) => new { Lesson = l, Student = s })
            .Join(db.Teachers, x => x.Lesson.TeacherId, t => t.Id, (x, t) => new { x.Lesson, x.Student, Teacher = t })
            .Join(db.Instruments, x => x.Lesson.InstrumentId, i => i.Id, (x, i) => new { x.Lesson, x.Student, x.Teacher, Instrument = i })
            .FirstOrDefaultAsync();

        if (next is null) return "Planlanmış bir dersiniz bulunmuyor.";

        var localStart = clock.ToSchoolLocal(next.Lesson.StartAt);
        var culture = new System.Globalization.CultureInfo("tr-TR");
        return $"{next.Student.FirstName}'nin sonraki {next.Instrument.Name.ToLower(culture)} dersi " +
               $"{localStart.ToString("d MMMM dddd HH:mm", culture)}.\nÖğretmen: {next.Teacher.FirstName} {next.Teacher.LastName}.";
    }

    // Veli panelindeki "Aidat" ekranıyla aynı borç (OpenDues). Eskiden yalnızca vadesi en ileri olan ham
    // satır okunuyordu: sonraki dönemi peşin ödeyip önceki dönemi açık kalan veliye "ödendi", kartta
    // borcu olmayana "vadesi geçmiş" deniyordu. Velinin bütün çocukları listelenir - kardeşi olan
    // veli tek çocuğun durumunu toplam borç sanmasın.
    private static async Task<string> ResolveDuesAsync(Guardian guardian, AbderaDbContext db, IClock clock)
    {
        var enrollments = await db.StudentGuardians
            .Where(link => link.GuardianId == guardian.Id)
            .Join(db.Students, link => link.StudentId, student => student.Id, (link, student) => student)
            .Join(db.Enrollments, student => student.Id, enrollment => enrollment.StudentId, (student, enrollment) => new { student, enrollment })
            .Join(db.Instruments, x => x.enrollment.InstrumentId, instrument => instrument.Id,
                (x, instrument) => new { x.enrollment.Id, x.student.FirstName, InstrumentName = instrument.Name })
            .ToDictionaryAsync(x => x.Id);
        if (enrollments.Count == 0)
            return await ResolveStudentIdAsync(guardian, db) is null
                ? "Kayıtlı bir öğrenci bulamadık." : "Kayıtlı bir aidat bilgisi bulunmuyor.";

        var dues = await OpenDues.ForEnrollmentsAsync(db, clock, enrollments.Keys);
        if (dues.Count == 0) return "Ödenmemiş aidatınız bulunmuyor. Teşekkür ederiz.";

        var culture = new System.Globalization.CultureInfo("tr-TR");
        var today = DateOnly.FromDateTime(clock.ToSchoolLocal(clock.UtcNow).Date);
        var lines = dues.Select(due =>
        {
            var owner = enrollments[due.EnrollmentId];
            var when = due.DueDate < today ? "vadesi geçmiş" : $"son gün {due.DueDate.ToString("d MMMM", culture)}";
            return $"• {owner.FirstName} · {owner.InstrumentName}: {BillingCycle.MessageLabel(due.Period)} dönemi aidatı " +
                   $"{due.Remaining.ToString("N2", culture)} {due.Currency}, {when}";
        });
        var total = dues.Count > 1
            ? $"\nToplam: {dues.Sum(due => due.Remaining).ToString("N2", culture)} {dues[0].Currency}" : "";
        return $"Ödenmemiş aidatınız:\n{string.Join("\n", lines)}{total}";
    }

    private static async Task<string> ResolveMakeupCreditsAsync(Guardian guardian, AbderaDbContext db, IClock clock)
    {
        var studentId = await ResolveStudentIdAsync(guardian, db);
        if (studentId is null) return "Kayıtlı bir öğrenci bulamadık.";

        // Süresi dolan hak gece taramasına kadar Available kalır; veliye kullanılamayacak hak sayılmaz.
        var now = clock.UtcNow;
        var availableCount = await db.MakeupCredits
            .CountAsync(c => c.StudentId == studentId && c.Status == MakeupCreditStatus.Available && c.ExpiresAt > now);

        return availableCount switch
        {
            0 => "Kullanılabilir telafi dersiniz bulunmuyor.",
            1 => "Kullanılabilir 1 telafi dersiniz bulunuyor.",
            _ => $"Kullanılabilir {availableCount} telafi dersiniz bulunuyor.",
        };
    }
}
