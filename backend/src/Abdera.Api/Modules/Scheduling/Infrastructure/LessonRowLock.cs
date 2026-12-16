using Abdera.Api.Modules.Scheduling.Domain;
using Abdera.Api.Shared;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;

namespace Abdera.Api.Modules.Scheduling.Infrastructure;

// Lesson'da concurrency kolonu yok (bkz. UpdateLesson): durumunu değiştiren yol satırı kilitler.
// Kilitsizken aynı derse aynı anda gelen iki yoklama ikincisinde UNIQUE (lesson_id) ile 500
// dönüyor, çift iptal öğrenciye iki telafi hakkı açıyordu (docs/10-decisions.md AW8).
internal static class LessonRowLock
{
    /// <returns>Açık bir transaction yoksa açılan transaction (çağıran commit eder), varsa null.</returns>
    public static async Task<IDbContextTransaction?> AcquireAsync(AbderaDbContext db, Lesson lesson)
    {
        var transaction = db.Database.CurrentTransaction is null ? await db.Database.BeginTransactionAsync() : null;
        await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM lessons WHERE id = {lesson.Id} FOR UPDATE");
        // Kilit beklenirken ders iptal edilmiş, taşınmış ya da tamamlanmış olabilir.
        await db.Entry(lesson).ReloadAsync();
        return transaction;
    }
}
