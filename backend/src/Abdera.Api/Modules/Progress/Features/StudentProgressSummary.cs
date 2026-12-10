using System.Security.Claims;
using Abdera.Api.Modules.Progress.Domain;
using Abdera.Api.Shared;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace Abdera.Api.Modules.Progress.Features;

// Gelişim ekranındaki yapay zekâ yorumları: her 4 haftalık dönem için öğretmen notlarından
// üretilen kısa yorum, en yeni dönem önce (docs/10-decisions.md AS).
//
// Üretim tembeldir (lazy): ekran açıldığında karar ProgressSummary.Decide'dadır - dönem bitince
// bir kez üretilir, arada kayıtlı yorum gösterilir. Not kaydetme akışı sağlayıcının gecikmesine
// veya hatasına hiç bağlı kalmaz. Uzun süredir ders alan bir öğrencinin ilk açılışında onlarca
// AI çağrısı yapılmasın diye bir istekte en fazla MaxGenerationsPerRequest yorum üretilir ve
// yalnızca son BackfillPeriods dönem geriye dönük doldurulur; kalanı sonraki açılışlarda gelir.
public static class StudentProgressSummary
{
    public const int MaxGenerationsPerRequest = 2;
    public const int BackfillPeriods = 6;

    public enum PeriodStatus
    {
        Ready,       // Yorum var (sağlayıcı geçici hata verdiyse son üretilen, IsStale=true)
        Waiting,     // Dönem sürüyor; 4 hafta dolunca yorumlanır
        Queued,      // Dönem bitti, yorum bir sonraki açılışta hazırlanacak (istek başı üretim sınırı)
        Unavailable, // AI sağlayıcısı yapılandırılmamış
        Failed,      // Sağlayıcı hata verdi ve gösterilecek önceki yorum yok
    }

    public record PeriodResponse(
        DateOnly Start,
        DateOnly End,
        bool IsCurrent,
        int NoteCount,
        PeriodStatus Status,
        string? Summary,
        DateTimeOffset? GeneratedAt,
        bool IsStale);

    public record Response(bool AiAvailable, IReadOnlyList<PeriodResponse> Periods);

    public static void MapStudentProgressSummary(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/students/{studentId:guid}/progress-summaries", GetAsync)
            .RequireAuthorization(AuthorizationPolicies.TeacherOrAdmin);
    }

    private static async Task<IResult> GetAsync(
        Guid studentId,
        ClaimsPrincipal principal,
        AbderaDbContext db,
        IClock clock,
        IProgressSummaryGenerator generator,
        ILoggerFactory loggerFactory,
        CancellationToken cancellationToken)
    {
        // StudentProgress.ListAsync ile aynı kapsam: öğretmen yalnızca kendi öğrencisini ve
        // yalnızca KENDİ notlarını görür; yorum da yalnızca o notlardan üretilir.
        var teacherScope = await ProgressAuthorization.EnsureStudentAccessAsync(studentId, principal, db);

        var query =
            from note in db.LessonNotes
            join lesson in db.Lessons on note.LessonId equals lesson.Id
            where lesson.StudentId == studentId
            select new { note, lesson };
        if (teacherScope is { } scopedTeacherId)
            query = query.Where(item => item.note.TeacherId == scopedTeacherId);

        // Sıralama projeksiyondan ÖNCE, ham ara tip üzerinde (CLAUDE.md "OrderBy sırası").
        var notes = await (
                from item in query
                join instrument in db.Instruments on item.lesson.InstrumentId equals instrument.Id
                select new { item.note, item.lesson.StartAt, InstrumentName = instrument.Name })
            .OrderBy(item => item.StartAt)
            .ThenBy(item => item.note.CreatedAt)
            .ToListAsync(cancellationToken);

        var periods = notes
            .GroupBy(item => ProgressPeriod.StartFor(DateOnly.FromDateTime(clock.ToSchoolLocal(item.StartAt).DateTime)))
            .OrderByDescending(group => group.Key)
            .ToList();
        var cached = await db.ProgressSummaries
            .Where(summary => summary.StudentId == studentId && summary.TeacherId == teacherScope)
            .ToDictionaryAsync(summary => summary.PeriodStart, cancellationToken);

        var today = DateOnly.FromDateTime(clock.ToSchoolLocal(clock.UtcNow).DateTime);
        var currentStart = ProgressPeriod.StartFor(today);
        string? studentFirstName = null;
        var generations = 0;
        var responses = new List<PeriodResponse>();

        for (var index = 0; index < periods.Count; index++)
        {
            var period = periods[index];
            var start = period.Key;
            var end = ProgressPeriod.LastDay(start);
            var noteCount = period.Count();
            var latestNoteAt = period.Max(item => item.note.CreatedAt);
            cached.TryGetValue(start, out var row);
            var withinBackfill = index < BackfillPeriods;

            PeriodResponse Result(PeriodStatus status, ProgressSummary? summary, bool isStale) => new(
                start, end, start == currentStart, noteCount, status,
                summary?.Summary, summary?.UpdatedAt, isStale);

            switch (ProgressSummary.Decide(row, noteCount, latestNoteAt, ProgressPeriod.HasEnded(start, today)))
            {
                case ProgressSummaryDecision.Waiting:
                    responses.Add(Result(PeriodStatus.Waiting, null, false));
                    continue;
                case ProgressSummaryDecision.ServeCached:
                    responses.Add(Result(PeriodStatus.Ready, row, false));
                    continue;
            }

            if (!generator.IsAvailable)
            {
                if (row is not null) responses.Add(Result(PeriodStatus.Ready, row, true));
                else if (withinBackfill) responses.Add(Result(PeriodStatus.Unavailable, null, false));
                continue;
            }
            if (!withinBackfill || generations >= MaxGenerationsPerRequest)
            {
                // Döneme sonradan not yazılmış eski bir yorum da olduğu gibi gösterilir.
                if (row is not null) responses.Add(Result(PeriodStatus.Ready, row, false));
                else if (withinBackfill) responses.Add(Result(PeriodStatus.Queued, null, false));
                continue;
            }

            generations++;
            studentFirstName ??= await db.Students
                .Where(student => student.Id == studentId)
                .Select(student => student.FirstName)
                .SingleAsync(cancellationToken);
            var request = new ProgressSummaryRequest(
                studentFirstName,
                period.TakeLast(Infrastructure.OpenAiProgressSummaryGenerator.MaxNotes).Select(item => new ProgressSummaryNote(
                    item.StartAt,
                    item.InstrumentName,
                    item.note.PieceTitle,
                    item.note.PieceDifficulty,
                    item.note.Practiced,
                    item.note.Note,
                    item.note.Homework,
                    item.note.NextGoal,
                    item.note.Rating ?? GrowthTrack.InferRating(item.note.Note))).ToList(),
                start,
                end);

            var result = await generator.GenerateAsync(request, cancellationToken);
            if (!result.Success || string.IsNullOrWhiteSpace(result.Summary))
            {
                // Sağlayıcı hatası ekranı bozmaz: varsa son yorum "güncel değil" işaretiyle döner.
                loggerFactory.CreateLogger(typeof(StudentProgressSummary))
                    .LogWarning("Gelişim yorumu üretilemedi: {Error}", result.Error);
                responses.Add(row is not null ? Result(PeriodStatus.Ready, row, true) : Result(PeriodStatus.Failed, null, false));
                continue;
            }

            var summaryText = result.Summary.Length > 2000 ? result.Summary[..2000] : result.Summary;
            var now = clock.UtcNow;
            if (row is null)
            {
                row = ProgressSummary.Create(studentId, teacherScope, start, summaryText, noteCount, latestNoteAt, generator.ModelName, now);
                db.ProgressSummaries.Add(row);
            }
            else
            {
                row.Refresh(summaryText, noteCount, latestNoteAt, generator.ModelName, now);
            }

            try
            {
                await db.SaveChangesAsync(cancellationToken);
            }
            catch (DbUpdateException ex) when (ex.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
            {
                // Aynı dönem için iki ekran aynı anda yorum üretti; diğerinin yazdığı satır
                // geçerli. Bu isteğin ürettiği metin yine de gösterilebilir - ikisi de aynı notlardan.
                db.Entry(row).State = EntityState.Detached;
            }
            responses.Add(Result(PeriodStatus.Ready, row, false));
        }

        return Results.Ok(new Response(generator.IsAvailable, responses));
    }
}
