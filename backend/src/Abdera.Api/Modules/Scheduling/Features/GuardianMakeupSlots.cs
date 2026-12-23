using Abdera.Api.Modules.Billing.Domain;
using Abdera.Api.Modules.People.Domain;
using Abdera.Api.Modules.Scheduling.Domain;
using Abdera.Api.Shared;
using Microsoft.EntityFrameworkCore;

namespace Abdera.Api.Modules.Scheduling.Features;

// Velinin telafi hakkı için seçebileceği tarihli saatler (docs/10-decisions.md BI). Liste bir ÖNERİDİR:
// son söz onay anında MakeupCredits.PlanAsync'in denetimlerindedir. Öğretmen, kurs ve süre velinin
// seçimi değil; hakkı doğuran dersten ve öğrencinin aktif kaydından çözülür.
internal static class GuardianMakeupSlots
{
    // SchoolPlans: saat portaldan seçilemez, okul planlar (grup dersi, saatleri tanımlı olmayan
    // öğretmen ya da öğrencinin aktif kursu yok). Boş liste ise "seçilebilir saat kalmadı" demektir.
    public record Offer(
        Guid TeacherId, Guid InstrumentId, string TeacherName, string InstrumentName, int DurationMinutes,
        bool SchoolPlans, IReadOnlyList<DateTimeOffset> Slots);

    public static async Task<Offer?> FindAsync(
        AbderaDbContext db, IClock clock, IConfiguration config, MakeupCredit credit, Lesson sourceLesson)
    {
        // MakeupCredits.PlanAsync ile aynı kural: hak kendi kursunda kullanılır; öğrenci o kursu
        // bıraktıysa aktif başka kursunda. Dersin kendi öğretmeni önce gelir.
        var course = await db.Enrollments
            .Where(e => e.StudentId == credit.StudentId && e.Status == EnrollmentStatus.Active)
            .Join(db.Teachers, e => e.TeacherId, t => t.Id, (e, t) => new { Enrollment = e, Teacher = t })
            .Join(db.Instruments, x => x.Enrollment.InstrumentId, i => i.Id, (x, i) => new { x.Enrollment, x.Teacher, Instrument = i })
            .OrderByDescending(x => x.Enrollment.InstrumentId == sourceLesson.InstrumentId)
            .ThenByDescending(x => x.Enrollment.TeacherId == sourceLesson.TeacherId)
            .ThenBy(x => x.Enrollment.CreatedAt)
            .Select(x => new
            {
                x.Enrollment.TeacherId,
                x.Enrollment.InstrumentId,
                x.Enrollment.CourseKind,
                TeacherName = x.Teacher.FirstName + " " + x.Teacher.LastName,
                InstrumentName = x.Instrument.Name,
            })
            .FirstOrDefaultAsync();
        if (course is null) return null;

        var duration = (int)(sourceLesson.EndAt - sourceLesson.StartAt).TotalMinutes;
        Offer Result(bool schoolPlans, IReadOnlyList<DateTimeOffset> slots) => new(
            course.TeacherId, course.InstrumentId, course.TeacherName, course.InstrumentName, duration, schoolPlans, slots);

        var windows = await db.TeacherAvailabilities
            .Where(a => a.TeacherId == course.TeacherId)
            .Select(a => new OpenSlotFinder.Window(a.DayOfWeek, a.StartTime, a.EndTime))
            .ToListAsync();
        if (course.CourseKind == CourseKind.Group || windows.Count == 0) return Result(true, []);

        DateOnly LocalDate(DateTimeOffset instant) => DateOnly.FromDateTime(clock.ToSchoolLocal(instant).DateTime);

        // En erken yarın: talep okulun onayını bekler. Hak penceresi EnsureWithinCreditWindow'un kuralı;
        // dersleri henüz yazılmamış günler (üretim ufkunun ötesi) boş görüneceği için sunulmaz.
        var today = LocalDate(clock.UtcNow);
        var from = new[] { today, LocalDate(sourceLesson.StartAt) }.Max().AddDays(1);
        var until = new[] { LocalDate(credit.ExpiresAt), SeriesExtension.HorizonEnd(today, config) }.Min();
        if (until < from) return Result(false, []);

        // Haftalık ders sınırı için aralık tam haftalara genişletilir.
        var rangeStart = LessonGenerator.ToUtcInstant(StudentWeeklyLessonPolicy.StartOfWeek(from), TimeOnly.MinValue, clock.SchoolTimeZone);
        var rangeEnd = LessonGenerator.ToUtcInstant(StudentWeeklyLessonPolicy.StartOfWeek(until).AddDays(7), TimeOnly.MinValue, clock.SchoolTimeZone);
        var lessons = await db.Lessons
            .Where(l => l.TeacherId == course.TeacherId || l.StudentId == credit.StudentId)
            .Where(l => l.Status != LessonStatus.Cancelled && l.Status != LessonStatus.Rescheduled)
            .Where(l => l.StartAt >= rangeStart && l.StartAt < rangeEnd)
            .Select(l => new { l.StudentId, l.StartAt, l.EndAt })
            .ToListAsync();

        // Başka bir velinin onay bekleyen isteği de o saati tutar; iki veli aynı saate yönlendirilmesin.
        var held = await db.GuardianLessonRequests
            .Where(r => r.Status == GuardianLessonRequestStatus.Pending && r.Kind == GuardianLessonRequestKind.Makeup)
            .Where(r => r.MakeupCreditId != credit.Id)
            .Where(r => r.TeacherId == course.TeacherId || r.StudentId == credit.StudentId)
            .Select(r => new { StartAt = r.ProposedStartAt!.Value, EndAt = r.ProposedEndAt!.Value })
            .ToListAsync();

        var groupHours = await db.LessonGroups
            .Where(g => g.TeacherId == course.TeacherId && g.Status == LessonGroupStatus.Active)
            .Select(g => new OpenSlotFinder.Busy(g.DayOfWeek, g.StartTime, g.DurationMinutes))
            .ToListAsync();
        var timeOffs = await db.TeacherTimeOffs
            .Where(t => t.TeacherId == course.TeacherId && t.EndsOn >= from && t.StartsOn <= until)
            .ToListAsync();
        var holidays = await db.SchoolCalendarDays
            .Where(d => d.Type == SchoolCalendarDayType.Holiday && d.Date >= from && d.Date <= until)
            .Select(d => d.Date)
            .ToHashSetAsync();
        var fullWeeks = lessons
            .Where(l => l.StudentId == credit.StudentId)
            .GroupBy(l => StudentWeeklyLessonPolicy.StartOfWeek(LocalDate(l.StartAt)))
            .Where(week => week.Count() >= StudentWeeklyLessonPolicy.MaximumLessons)
            .Select(week => week.Key)
            .ToHashSet();

        var busy = lessons.Select(l => (l.StartAt, l.EndAt)).Concat(held.Select(h => (h.StartAt, h.EndAt)))
            .Select(range =>
            {
                var start = clock.ToSchoolLocal(range.StartAt).DateTime;
                return (DateOnly.FromDateTime(start), TimeOnly.FromDateTime(start),
                    TimeOnly.FromDateTime(clock.ToSchoolLocal(range.EndAt).DateTime));
            })
            .ToList();

        var slots = OpenSlotFinder.DatedFreeStarts(windows, busy, groupHours, duration, from, until, date =>
                holidays.Contains(date) || timeOffs.Any(t => t.Covers(date)) ||
                fullWeeks.Contains(StudentWeeklyLessonPolicy.StartOfWeek(date)))
            .Select(slot => LessonGenerator.ToUtcInstant(slot.Date, slot.StartTime, clock.SchoolTimeZone))
            .Where(startAt => startAt < credit.ExpiresAt)
            .ToList();
        return Result(false, slots);
    }
}
