using Abdera.Api.Shared;
using Microsoft.EntityFrameworkCore;

namespace Abdera.Api.Modules.Recap.Domain;

// Tek satırlık ayar (BillingSettings ile aynı desen): velilere açılmış yıl özeti dönemi, "2026" ya da
// "2026-2027". Boşsa hiçbir veli özet görmez (docs/10-decisions.md BL4).
public class RecapSettings
{
    public static readonly Guid SingletonId = Guid.Parse("00000000-0000-0000-0000-0000000000c1");

    public Guid Id { get; private set; }
    public string? GuardianPeriod { get; private set; }
    public Guid? UpdatedBy { get; private set; }
    public DateTimeOffset CreatedAt { get; private set; }
    public DateTimeOffset UpdatedAt { get; private set; }

    private RecapSettings() { }

    public static RecapSettings Create(DateTimeOffset now) => new() { Id = SingletonId, CreatedAt = now, UpdatedAt = now };

    public static Task<string?> PublishedPeriodAsync(AbderaDbContext db) =>
        db.RecapSettings.AsNoTracking().Where(item => item.Id == SingletonId).Select(item => item.GuardianPeriod).SingleOrDefaultAsync();

    public void SetGuardianPeriod(string? period, Guid? updatedBy, DateTimeOffset now)
    {
        GuardianPeriod = period;
        UpdatedBy = updatedBy;
        UpdatedAt = now;
    }
}
