using System.Security.Claims;
using Abdera.Api.Modules.Attendance.Domain;
using Abdera.Api.Modules.Progress.Domain;
using Abdera.Api.Modules.Scheduling.Domain;
using Abdera.Api.Shared;
using Microsoft.EntityFrameworkCore;

namespace Abdera.Api.Modules.Progress.Features;

// Gelişim ekranının en üstündeki "Gelişim çizgisi" (docs/10-decisions.md AS). Hesap GrowthTrack'te;
// bu uç yalnızca dersleri, yoklamayı ve ders derecelerini toplar.
//
// Zaman akışının filtrelerinden (öğretmen, zorluk, tarih) bağımsızdır: filtre çizgiyi yeniden
// şekillendirmesin. Her enstrümana ayrı çizgi: iki kursa giden öğrencinin piyanosu gitarını
// şişirmez. Öğretmen yalnızca KENDİ derslerini görür (StudentProgress ile aynı kapsam).
public static class StudentGrowth
{
    private const int NoteExcerptLength = 160;

    public record PointResponse(
        Guid LessonId,
        DateTimeOffset StartAt,
        GrowthPointKind Kind,
        int? Rating,
        bool RatingInferred,
        double Delta,
        double Score,
        string? Note);

    public record TrackResponse(
        Guid InstrumentId,
        string InstrumentName,
        double Score,
        int LessonsToTakdirGood,
        int LessonsToTakdirExcellent,
        IReadOnlyList<PointResponse> Points);

    public record Response(
        double StartScore,
        double TakdirScore,
        double TesekkurScore,
        IReadOnlyList<TrackResponse> Tracks);

    public static void MapStudentGrowth(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/students/{studentId:guid}/growth", GetAsync)
            .RequireAuthorization(AuthorizationPolicies.TeacherOrAdmin);
    }

    private static async Task<IResult> GetAsync(
        Guid studentId,
        ClaimsPrincipal principal,
        AbderaDbContext db,
        IClock clock,
        CancellationToken cancellationToken)
    {
        var teacherScope = await ProgressAuthorization.EnsureStudentAccessAsync(studentId, principal, db);
        var now = clock.UtcNow;

        // Yalnızca geçmiş, iptal edilmemiş/ertelenmemiş dersler. Sıralama projeksiyondan önce.
        var lessonQuery = db.Lessons.Where(lesson =>
            lesson.StudentId == studentId &&
            lesson.StartAt <= now &&
            lesson.Status != LessonStatus.Cancelled &&
            lesson.Status != LessonStatus.Rescheduled);
        if (teacherScope is { } scopedTeacherId)
            lessonQuery = lessonQuery.Where(lesson => lesson.TeacherId == scopedTeacherId);

        var lessons = await (
                from lesson in lessonQuery
                join instrument in db.Instruments on lesson.InstrumentId equals instrument.Id
                orderby lesson.StartAt
                select new { lesson.Id, lesson.StartAt, lesson.InstrumentId, InstrumentName = instrument.Name })
            .ToListAsync(cancellationToken);
        var lessonIds = lessons.Select(lesson => lesson.Id).ToList();

        var attendance = await db.LessonAttendances
            .Where(item => lessonIds.Contains(item.LessonId))
            .Select(item => new { item.LessonId, item.Status })
            .ToDictionaryAsync(item => item.LessonId, item => item.Status, cancellationToken);

        var noteQuery = db.LessonNotes.Where(note => lessonIds.Contains(note.LessonId));
        if (teacherScope is { } noteTeacherId)
            noteQuery = noteQuery.Where(note => note.TeacherId == noteTeacherId);
        var notes = (await noteQuery
                .OrderBy(note => note.CreatedAt)
                .Select(note => new { note.LessonId, note.Rating, note.Note, note.CreatedAt })
                .ToListAsync(cancellationToken))
            .GroupBy(note => note.LessonId)
            .ToDictionary(group => group.Key, group => group.ToList());

        var tracks = lessons
            .GroupBy(lesson => new { lesson.InstrumentId, lesson.InstrumentName })
            .Select(group =>
            {
                var inputs = group.Select(lesson =>
                {
                    notes.TryGetValue(lesson.Id, out var lessonNotes);
                    // Bir derse birden fazla not düşebilir: derece en son derecelendirilmiş nottan,
                    // çıkarım ve ipucu metni en son nottan.
                    var rating = lessonNotes?.LastOrDefault(note => note.Rating is not null)?.Rating;
                    var text = lessonNotes?.LastOrDefault()?.Note;
                    return new GrowthLesson(lesson.Id, lesson.StartAt, ToGrowthAttendance(attendance, lesson.Id), rating, text);
                }).ToList();
                var texts = inputs.ToDictionary(input => input.LessonId, input => input.NoteText);
                var points = GrowthTrack.Build(inputs);
                var score = points.Count == 0 ? GrowthTrack.StartScore : points[^1].Score;
                return new TrackResponse(
                    group.Key.InstrumentId,
                    group.Key.InstrumentName,
                    Math.Round(score, 2),
                    GrowthTrack.LessonsToTakdir(score, GrowthTrack.Good),
                    GrowthTrack.LessonsToTakdir(score, GrowthTrack.Excellent),
                    points.Select(point => new PointResponse(
                        point.LessonId, point.StartAt, point.Kind, point.Rating, point.RatingInferred,
                        Math.Round(point.Delta, 2), Math.Round(point.Score, 2), Excerpt(texts[point.LessonId]))).ToList());
            })
            // En çok dersi olan enstrüman önce: ekran ilk sekmede asıl kursu açsın.
            .OrderByDescending(track => track.Points.Count)
            .ThenBy(track => track.InstrumentName)
            .ToList();

        return Results.Ok(new Response(GrowthTrack.StartScore, GrowthTrack.TakdirScore, GrowthTrack.TesekkurScore, tracks));
    }

    private static GrowthAttendance ToGrowthAttendance(Dictionary<Guid, AttendanceStatus> attendance, Guid lessonId) =>
        !attendance.TryGetValue(lessonId, out var status) ? GrowthAttendance.Unknown : status switch
        {
            AttendanceStatus.Absent => GrowthAttendance.Absent,
            AttendanceStatus.Excused => GrowthAttendance.Excused,
            _ => GrowthAttendance.Present,
        };

    private static string? Excerpt(string? text)
    {
        if (string.IsNullOrWhiteSpace(text)) return null;
        var flat = text.Trim().ReplaceLineEndings(" ");
        return flat.Length <= NoteExcerptLength ? flat : flat[..NoteExcerptLength] + "…";
    }
}
