using Abdera.Api.Modules.Billing.Domain;
using Abdera.Api.Shared;
using Microsoft.EntityFrameworkCore;

namespace Abdera.Api.Modules.Billing.Features;

// Veliye giden aidat hatırlatmasının konusu: hatırlatılan aidatın kaydındaki TÜM açık borç. Velinin
// tek bir dönemin tutarını görüp kalanını bilmemesi kafa karıştırıyordu (kartta "Ödeme al · ₺18.000",
// mesajda 6.000). Birebir kayıtta liste kartın kendi hesabıdır (AttendanceCards - kartın "Ödeme al"
// tutarıyla aynı), kartı olmayan kayıtta (grup dersi) vadesi gelmiş açık aidatlardır.
public static class ReminderDues
{
    public record Line(Guid ReceivableId, string Period, decimal Remaining);

    public record Summary(IReadOnlyList<Line> Lines, string Currency)
    {
        public decimal Total => Lines.Sum(line => line.Remaining);
    }

    public static async Task<Summary> ForAsync(Receivable reminded, AbderaDbContext db, IClock clock)
    {
        var card = await AttendanceCards.LoadCardAsync(db, clock, reminded.EnrollmentId);
        var lines = card?.CountingFrom is not null
            ? card.Cycles
                .Select(cycle => cycle.Receivable)
                .Where(r => r is { AccruedOn: not null } && r.Status is not (ReceivableStatus.Paid or ReceivableStatus.Cancelled))
                .Select(r => new Line(r!.Id, r.Period, r.Amount - r.Paid))
                .ToList()
            : await MonthlyLinesAsync(reminded, db, clock);

        // Hatırlatılan aidat listede yoksa (örn. sayaç öncesinden kalmış eski bir aylık aidat) o da
        // yazılır - hatırlatmanın konusu mesajdan düşmemeli.
        if (!lines.Any(line => line.ReceivableId == reminded.Id)
            && reminded.Status is not (ReceivableStatus.Paid or ReceivableStatus.Cancelled))
        {
            var paid = (await Receivables.ComputeTotalsPaidAsync([reminded.Id], db)).GetValueOrDefault(reminded.Id);
            lines.Insert(0, new Line(reminded.Id, reminded.Period, reminded.Amount - paid));
        }

        return new Summary(
            lines.Where(line => line.Remaining > 0).DistinctBy(line => line.ReceivableId).ToList(),
            reminded.Currency);
    }

    private static async Task<List<Line>> MonthlyLinesAsync(Receivable reminded, AbderaDbContext db, IClock clock)
    {
        var today = DateOnly.FromDateTime(clock.ToSchoolLocal(clock.UtcNow).Date);
        var open = (await db.Receivables.AsNoTracking()
                .Where(r => r.EnrollmentId == reminded.EnrollmentId
                    && r.Status != ReceivableStatus.Paid && r.Status != ReceivableStatus.Cancelled)
                .ToListAsync())
            .Where(r => r.Id == reminded.Id || r.DueDate <= today)
            .OrderBy(r => r.DueDate).ThenBy(r => r.Period, StringComparer.Ordinal)
            .ToList();
        var paid = await Receivables.ComputeTotalsPaidAsync(open.Select(r => r.Id), db);
        return open.Select(r => new Line(r.Id, r.Period, r.Amount - paid.GetValueOrDefault(r.Id))).ToList();
    }
}
