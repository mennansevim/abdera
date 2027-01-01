using Abdera.Api.Modules.Attendance.Domain;
using Abdera.Api.Modules.Progress.Domain;
using Abdera.Api.Modules.Recap.Domain;
using Abdera.Api.Modules.Scheduling.Domain;
using Abdera.Api.Modules.Show.Domain;
using Abdera.Api.Shared;
using Microsoft.EntityFrameworkCore;

namespace Abdera.Api.Modules.Recap.Features;

// Yalnızca yönetici: kareler okulun dışına çıkmak için üretilir, paylaşma kararı okulundur.
public static class Recap
{
    private const int MaxListed = 4;

    // EstimatedFrom doluysa kayıtlar o gün başlamıştır; ders, derse geliş, süre ve gün sayıları dönemin tamamına
    // oranlanmış tahmindir (RecapCalculator.FullPeriodFactor). Diğer sayılar hep gerçek kayıttır.
    public record PeriodResponse(string Key, DateOnly From, DateOnly To, bool InProgress, DateOnly? EstimatedFrom);
    public record NamedCount(string Name, int Count);
    public record ShowEntry(string Title, string? PieceTitle);

    // MinutesPartial: karta elle yazılan geçmiş derslerin süresi bilinmez, toplam süre alt sınırdır.
    public record SchoolResponse(
        PeriodResponse Period, int Students, int Sessions, int Attendances, int Minutes, bool MinutesPartial,
        int NewStudents, IReadOnlyList<int> Weekdays, string? TopTime, IReadOnlyList<NamedCount> Branches,
        int Shows, int Performers);

    // Soyadı bilerek yok: kare herkese açık bir yerde paylaşılabilir.
    public record StudentResponse(
        PeriodResponse Period, Guid StudentId, string FirstName, int Lessons, int Minutes, bool MinutesPartial,
        IReadOnlyList<int> Weekdays, string? TopTime, int LongestStreak, int Excellent,
        int PieceCount, IReadOnlyList<string> Pieces, IReadOnlyList<ShowEntry> Shows, IReadOnlyList<string> Branches);

    private sealed record Row(Guid LessonId, Guid BranchId, RecapLesson Lesson);

    public static void MapRecap(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/recap").RequireAuthorization(AuthorizationPolicies.AdminOnly);
        group.MapGet("/school", GetSchoolAsync);
        group.MapGet("/students/{studentId:guid}", GetStudentAsync);
    }

    private static async Task<IResult> GetSchoolAsync(
        string? period, AbderaDbContext db, IClock clock, CancellationToken cancellationToken)
    {
        var range = RecapPeriod.Parse(period);
        var (factor, estimatedFrom) = await EstimateAsync(range, db, clock, cancellationToken);
        var rows = await LoadAsync(range, null, db, clock, cancellationToken);
        var manual = await LoadManualAsync(range, null, db, clock, cancellationToken);
        var attended = rows.Where(row => row.Lesson.Attended).ToList();
        var sessions = RecapCalculator.Sessions(attended.Select(row => row.Lesson));

        var branchCounts = attended.Select(row => (row.BranchId, row.Lesson.StudentId))
            .Concat(manual.Select(entry => (entry.BranchId, entry.StudentId)))
            .Distinct().GroupBy(pair => pair.BranchId).ToDictionary(group => group.Key, group => group.Count());
        var branchNames = await BranchNamesAsync(branchCounts.Keys, db, cancellationToken);

        var newStudents = await db.Enrollments.AsNoTracking()
            .GroupBy(enrollment => enrollment.StudentId)
            .Select(group => group.Min(enrollment => enrollment.StartedAt))
            .CountAsync(first => first >= range.From && first <= range.To, cancellationToken);

        var performances = await Performances(range, db, clock)
            .Select(item => new { item.ShowEventId, item.StudentId }).Distinct().ToListAsync(cancellationToken);

        return Results.Ok(new SchoolResponse(
            ToResponse(range, estimatedFrom, clock),
            attended.Select(row => row.Lesson.StudentId).Concat(manual.Select(entry => entry.StudentId)).Distinct().Count(),
            RecapCalculator.Scale(sessions.Count, factor),
            RecapCalculator.Scale(attended.Count + manual.Count, factor),
            RecapCalculator.Scale(sessions.Sum(session => session.Minutes), factor),
            manual.Count > 0,
            newStudents,
            Scaled(RecapCalculator.Weekdays(sessions.Select(session => session.LocalStart.DayOfWeek)), factor),
            RecapCalculator.TopTime(sessions.Select(session => session.LocalStart), byHour: true),
            branchCounts.Select(pair => new NamedCount(branchNames[pair.Key], pair.Value))
                .OrderByDescending(branch => branch.Count).ThenBy(branch => branch.Name).Take(MaxListed).ToList(),
            performances.Select(item => item.ShowEventId).Distinct().Count(),
            performances.Select(item => item.StudentId).Distinct().Count()));
    }

    private static async Task<IResult> GetStudentAsync(
        Guid studentId, string? period, AbderaDbContext db, IClock clock, CancellationToken cancellationToken) =>
        Results.Ok(await BuildStudentAsync(studentId, RecapPeriod.Parse(period), db, clock, cancellationToken));

    // Yöneticinin ve velinin gördüğü sayılar aynı yerden gelir (GuardianRecap).
    internal static async Task<StudentResponse> BuildStudentAsync(
        Guid studentId, RecapPeriod range, AbderaDbContext db, IClock clock, CancellationToken cancellationToken)
    {
        var firstName = await db.Students.AsNoTracking().Where(student => student.Id == studentId)
            .Select(student => student.FirstName).SingleOrDefaultAsync(cancellationToken)
            ?? throw new NotFoundException("Öğrenci bulunamadı.");

        var (factor, estimatedFrom) = await EstimateAsync(range, db, clock, cancellationToken);
        var rows = await LoadAsync(range, studentId, db, clock, cancellationToken);
        var manual = await LoadManualAsync(range, studentId, db, clock, cancellationToken);
        var attended = rows.Where(row => row.Lesson.Attended).ToList();
        var lessonIds = attended.Select(row => row.LessonId).ToList();

        var notes = await db.LessonNotes.AsNoTracking()
            .Where(note => lessonIds.Contains(note.LessonId))
            .Select(note => new { note.LessonId, note.Rating, note.PieceTitle })
            .ToListAsync(cancellationToken);
        var pieces = notes.Where(note => !string.IsNullOrWhiteSpace(note.PieceTitle))
            .GroupBy(note => note.PieceTitle!.Trim(), StringComparer.OrdinalIgnoreCase)
            .OrderByDescending(group => group.Count()).ThenBy(group => group.Key)
            .Select(group => group.Key).ToList();

        var shows = await Performances(range, db, clock).Where(item => item.StudentId == studentId)
            .Join(db.ShowEvents.AsNoTracking(), item => item.ShowEventId, show => show.Id, (item, show) => new { item, show })
            .OrderBy(x => x.show.StartsAt).ThenBy(x => x.item.Position)
            .Select(x => new ShowEntry(x.show.Title, x.item.PieceTitle))
            .Take(MaxListed).ToListAsync(cancellationToken);

        var branchNames = await BranchNamesAsync(
            attended.Select(row => row.BranchId).Concat(manual.Select(entry => entry.BranchId)).Distinct(), db, cancellationToken);

        return new StudentResponse(
            ToResponse(range, estimatedFrom, clock), studentId, firstName,
            RecapCalculator.Scale(attended.Count + manual.Count, factor),
            RecapCalculator.Scale(attended.Sum(row => row.Lesson.Minutes), factor),
            manual.Count > 0,
            Scaled(RecapCalculator.Weekdays(attended.Select(row => row.Lesson.LocalStart.DayOfWeek)
                .Concat(manual.Select(entry => entry.Date.DayOfWeek))), factor),
            RecapCalculator.TopTime(attended.Select(row => row.Lesson.LocalStart), byHour: false),
            RecapCalculator.LongestStreak(rows.Select(row => row.Lesson)),
            notes.Where(note => note.Rating == GrowthTrack.Excellent).Select(note => note.LessonId).Distinct().Count(),
            pieces.Count, pieces.Take(MaxListed).ToList(), shows,
            branchNames.Values.Order().ToList());
    }

    // O dönemde özeti boş çıkmayacak öğrenciler: en az bir derse gelmiş olanlar.
    internal static async Task<List<Guid>> WithLessonsAsync(
        IReadOnlyCollection<Guid> studentIds, RecapPeriod range, AbderaDbContext db, IClock clock, CancellationToken cancellationToken)
    {
        var found = new List<Guid>();
        foreach (var studentId in studentIds)
        {
            if ((await LoadAsync(range, studentId, db, clock, cancellationToken)).Any(row => row.Lesson.Attended)
                || (await LoadManualAsync(range, studentId, db, clock, cancellationToken)).Count > 0)
                found.Add(studentId);
        }
        return found;
    }

    // Yoklaması alınmış dersler. Yoklama varsa ders yapılmıştır; yalnızca iptal edilen ders dışarıda kalır.
    private static async Task<List<Row>> LoadAsync(
        RecapPeriod range, Guid? studentId, AbderaDbContext db, IClock clock, CancellationToken cancellationToken)
    {
        var from = StartOf(range.From, clock);
        var until = StartOf(range.To.AddDays(1), clock);
        var now = clock.UtcNow;
        var rows = await db.Lessons.AsNoTracking()
            .Where(lesson => lesson.StartAt >= from && lesson.StartAt < until && lesson.StartAt <= now
                && lesson.Status != LessonStatus.Cancelled && (studentId == null || lesson.StudentId == studentId))
            .Join(db.LessonAttendances.AsNoTracking(), lesson => lesson.Id, attendance => attendance.LessonId,
                (lesson, attendance) => new
                {
                    lesson.Id, lesson.StudentId, lesson.TeacherId, lesson.InstrumentId, lesson.StartAt, lesson.EndAt, attendance.Status,
                })
            .ToListAsync(cancellationToken);
        return rows.Select(row => new Row(row.Id, row.InstrumentId, new RecapLesson(
            row.StudentId, row.TeacherId, clock.ToSchoolLocal(row.StartAt).DateTime,
            (int)(row.EndAt - row.StartAt).TotalMinutes, row.Status == AttendanceStatus.Present))).ToList();
    }

    private sealed record ManualRow(Guid StudentId, Guid BranchId, DateOnly Date);

    // Karta elle yazılan geçmiş dersler (AD10). O gün aynı kursun sistemde dersi varsa sistemdeki esastır.
    private static async Task<List<ManualRow>> LoadManualAsync(
        RecapPeriod range, Guid? studentId, AbderaDbContext db, IClock clock, CancellationToken cancellationToken)
    {
        var entries = await db.ManualAttendanceEntries.AsNoTracking()
            .Where(entry => entry.Date >= range.From && entry.Date <= range.To)
            .Join(db.Enrollments.AsNoTracking(), entry => entry.EnrollmentId, enrollment => enrollment.Id,
                (entry, enrollment) => new { entry.Date, enrollment.StudentId, enrollment.TeacherId, enrollment.InstrumentId })
            .Where(x => studentId == null || x.StudentId == studentId)
            .ToListAsync(cancellationToken);
        if (entries.Count == 0) return [];

        var recorded = (await LoadAsync(range, studentId, db, clock, cancellationToken))
            .Select(row => (row.Lesson.StudentId, row.BranchId, DateOnly.FromDateTime(row.Lesson.LocalStart))).ToHashSet();
        return entries.Select(entry => new ManualRow(entry.StudentId, entry.InstrumentId, entry.Date)).Distinct()
            .Where(entry => !recorded.Contains((entry.StudentId, entry.BranchId, entry.Date))).ToList();
    }

    // Tarihi geçmiş gösterilerin sahne sıraları. Gösterinin durumu esas alınmaz: sahne ekranı hiç
    // açılmadan yapılan gösteri "Taslak" kalır.
    private static IQueryable<ShowItem> Performances(RecapPeriod range, AbderaDbContext db, IClock clock)
    {
        var from = StartOf(range.From, clock);
        var until = StartOf(range.To.AddDays(1), clock);
        var now = clock.UtcNow;
        return db.ShowItems.AsNoTracking().Where(item =>
            item.Kind == ShowItemKind.Performance && item.StudentId != null
            && db.ShowEvents.Any(show => show.Id == item.ShowEventId
                && show.StartsAt >= from && show.StartsAt < until && show.StartsAt <= now));
    }

    private static Task<Dictionary<Guid, string>> BranchNamesAsync(
        IEnumerable<Guid> ids, AbderaDbContext db, CancellationToken cancellationToken)
    {
        var wanted = ids.ToList();
        return db.Instruments.AsNoTracking().Where(branch => wanted.Contains(branch.Id))
            .ToDictionaryAsync(branch => branch.Id, branch => branch.Name, cancellationToken);
    }

    // Okulun ilk yoklaması: bütün öğrencilere aynı oran uygulanır.
    private static async Task<(double Factor, DateOnly? From)> EstimateAsync(
        RecapPeriod range, AbderaDbContext db, IClock clock, CancellationToken cancellationToken)
    {
        var first = await db.Lessons.AsNoTracking().Where(lesson => lesson.Status != LessonStatus.Cancelled)
            .Join(db.LessonAttendances.AsNoTracking(), lesson => lesson.Id, attendance => attendance.LessonId,
                (lesson, attendance) => (DateTimeOffset?)lesson.StartAt)
            .MinAsync(cancellationToken);
        DateOnly? recordsFrom = first is { } start ? DateOnly.FromDateTime(clock.ToSchoolLocal(start).DateTime) : null;
        var factor = RecapCalculator.FullPeriodFactor(range, recordsFrom, Today(clock));
        return (factor, factor > 1 ? recordsFrom : null);
    }

    private static int[] Scaled(int[] counts, double factor) => counts.Select(count => RecapCalculator.Scale(count, factor)).ToArray();

    private static DateOnly Today(IClock clock) => DateOnly.FromDateTime(clock.ToSchoolLocal(clock.UtcNow).DateTime);

    private static PeriodResponse ToResponse(RecapPeriod range, DateOnly? estimatedFrom, IClock clock) =>
        new(range.Key, range.From, range.To, range.To >= Today(clock), estimatedFrom);

    private static DateTimeOffset StartOf(DateOnly date, IClock clock) =>
        new(TimeZoneInfo.ConvertTimeToUtc(date.ToDateTime(TimeOnly.MinValue), clock.SchoolTimeZone));
}
