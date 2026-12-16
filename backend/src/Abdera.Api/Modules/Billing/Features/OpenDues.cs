using Abdera.Api.Modules.Billing.Domain;
using Abdera.Api.Shared;
using Microsoft.EntityFrameworkCore;

namespace Abdera.Api.Modules.Billing.Features;

// "Bu kaydın açık borcu ne?" sorusunun ekranlar arası tek yanıtı (docs/10-decisions.md AW5). Birebir
// kayıtta borç kartın okuduğu hâlidir: dönemi başlamamış aidat borç değildir, vade dönemin ilk
// dersinden 7 gün sonradır. Kartı olmayan kayıtta (grup dersi) aidat satırının kendisidir.
// Ham satırı okuyan ekranlar kartta borcu olmayan veliye "vadesi geçmiş aidatınız var" diyordu.
public static class OpenDues
{
    public record Line(
        Guid EnrollmentId, Guid ReceivableId, string Period, decimal Remaining, string Currency,
        DateOnly DueDate, ReceivableStatus Status);

    public static async Task<List<Line>> ForEnrollmentsAsync(
        AbderaDbContext db, IClock clock, IReadOnlyCollection<Guid> enrollmentIds)
    {
        var open = await db.Receivables.AsNoTracking()
            .Where(r => enrollmentIds.Contains(r.EnrollmentId)
                && r.Status != ReceivableStatus.Paid && r.Status != ReceivableStatus.Cancelled)
            .ToListAsync();
        if (open.Count == 0) return [];

        var cards = (await AttendanceCards.LoadCardsForAsync(db, clock, open.Select(r => r.EnrollmentId).Distinct().ToList()))
            .Where(card => card.CountingFrom is not null)
            .ToDictionary(card => card.EnrollmentId);

        var lines = cards.Values
            .SelectMany(card => card.Cycles
                .Select(cycle => cycle.Receivable)
                .Where(r => r is { AccruedOn: not null } && r.Status is not (ReceivableStatus.Paid or ReceivableStatus.Cancelled))
                .Select(r => new Line(card.EnrollmentId, r!.Id, r.Period, r.Amount - r.Paid, r.Currency, r.DueDate, r.Status)))
            .ToList();

        var uncarded = open.Where(r => !cards.ContainsKey(r.EnrollmentId)).ToList();
        var paid = await Receivables.ComputeTotalsPaidAsync(uncarded.Select(r => r.Id), db);
        lines.AddRange(uncarded.Select(r => new Line(
            r.EnrollmentId, r.Id, r.Period, r.Amount - paid.GetValueOrDefault(r.Id), r.Currency, r.DueDate, r.Status)));

        return lines.Where(line => line.Remaining > 0m)
            .OrderBy(line => line.DueDate).ThenBy(line => line.Period, StringComparer.Ordinal)
            .ToList();
    }
}
