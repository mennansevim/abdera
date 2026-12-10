using System.Text.Json;
using Abdera.Api.Modules.Auth.Domain;
using Abdera.Api.Modules.Billing.Domain;
using Abdera.Api.Modules.People.Domain;
using Abdera.Api.Shared;
using Microsoft.EntityFrameworkCore;

namespace Abdera.Api.Modules.Billing.Infrastructure;

// Tek seferlik düzeltme (2026-12-10, docs/10-decisions.md AR6). Kardeş indirimi %5'ten %4'e indi ve
// net tutar 50 TL'ye yuvarlanıyor; kullanıcı açılmış ama ödenmemiş kardeş aidatlarının da yeni
// tutara (5.700 -> 5.750) geçmesini istedi ("Açıkları da güncelle"). Fiyat snapshot'ı (A1) para
// girmiş satırı korur: EnrollmentReceivableRepricer ödeme görmüş, iptal edilmiş ve peşin plana
// bağlı satıra dokunmaz, değişen her satırı audit_log'a yazar.
//
// Kapsam dar tutuldu: yalnızca künyesinde kardeş işareti olan öğrencinin, gerekçesi kardeş indirimi
// olan açık aidatı. Başka bir sebeple eskimiş satırlar (ör. sonradan değişen çoklu kurs durumu) bu
// kararın konusu değil, kendiliğinden yeniden fiyatlanmaz.
//
// Açılışta bir kez çalışır (GroupDuesRepriceBackfill ile aynı desen): migration politikayı %4'e
// çektikten sonra çalışır, bitince audit_log'a işaret satırı düşer; işaret varsa bir daha çalışmaz.
public static class SiblingDuesRepriceBackfill
{
    public const string MarkerAction = "maintenance.sibling_dues_repriced_backfill";
    public const string RepriceAction = "receivable.repriced_after_policy_change";

    private const string SiblingReasonPrefix = "Kardeş indirimi";

    public static async Task RunOnceAsync(WebApplication app)
    {
        using var scope = app.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AbderaDbContext>();
        var clock = scope.ServiceProvider.GetRequiredService<IClock>();
        var logger = scope.ServiceProvider.GetRequiredService<ILogger<Program>>();

        try
        {
            if (await db.AuditLogs.AnyAsync(log => log.Action == MarkerAction)) return;

            var now = clock.UtcNow;
            var changed = await RepriceSiblingDuesAsync(db, now);
            db.AuditLogs.Add(AuditLog.Record(
                null, MarkerAction, nameof(Receivable), Guid.Empty, now,
                afterJson: JsonSerializer.Serialize(new { repricedReceivables = changed })));
            await db.SaveChangesAsync();

            logger.LogInformation("Kardeş aidat düzeltmesi: {Count} açık aidat yeniden fiyatlandı.", changed);
        }
        catch (Exception exception)
        {
            // Düzeltme açılışı düşürmemeli; işaret yazılmadığı için bir sonraki açılışta yeniden dener.
            logger.LogError(exception, "Kardeş aidat düzeltmesi tamamlanamadı.");
        }
    }

    // Çağıran SaveChanges'i yapar.
    public static async Task<int> RepriceSiblingDuesAsync(AbderaDbContext db, DateTimeOffset now)
    {
        var siblingStudentIds = await db.Students
            .Where(student => student.SiblingDiscount)
            .Select(student => student.Id)
            .ToListAsync();
        var enrollments = await db.Enrollments
            .Where(enrollment => siblingStudentIds.Contains(enrollment.StudentId))
            .ToListAsync();

        var changed = 0;
        foreach (var enrollment in enrollments)
        {
            changed += await EnrollmentReceivableRepricer.RepriceUnpaidAsync(
                enrollment, db, null, now,
                only: receivable => receivable.DiscountReason != null
                    && receivable.DiscountReason.StartsWith(SiblingReasonPrefix, StringComparison.Ordinal),
                auditAction: RepriceAction);
        }
        return changed;
    }
}
