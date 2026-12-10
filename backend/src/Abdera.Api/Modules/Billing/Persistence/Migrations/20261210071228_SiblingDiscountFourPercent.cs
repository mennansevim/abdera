using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Abdera.Api.Modules.Billing.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class SiblingDiscountFourPercent : Migration
    {
        // Kardeş indirimi %5'ten %4'e iner ve net tutar 50 TL'ye yuvarlanır (docs/10-decisions.md AR;
        // yuvarlama TuitionCalculator'da). Yalnızca politika hâlâ seed edilmiş %5'teyse değişir -
        // yönetici başka bir oran girdiyse onun kararına dokunulmaz. Yazılmış aidatlar değişmez
        // (fiyat snapshot'ı, A1); yeni oran bundan sonra açılan aidatlara uygulanır.
        //
        // Politika değişimi audit_log'a yazılır (CLAUDE.md: para değiştiren her şey), BillingPolicy
        // uç noktasıyla aynı eylem ve anahtarlarla; sistem kaynaklı olduğu için actor null. Önce
        // audit satırı, sonra güncelleme: aynı WHERE ikisinin de aynı satırı görmesini sağlar.
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql(ChangeSiblingPercent(from: 5, to: 4));
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql(ChangeSiblingPercent(from: 4, to: 5));
        }

        private static string ChangeSiblingPercent(int from, int to) => $"""
            INSERT INTO audit_log (id, actor_user_id, action, entity_type, entity_id, before_json, after_json, created_at)
            SELECT gen_random_uuid(), NULL, 'billing_policy.updated', 'BillingSettings', id,
                   jsonb_build_object(
                       'multiCourse', multi_course_discount_percent, 'sibling', sibling_discount_percent,
                       'dueDay', due_day_of_month, 'cycleBillingStartsOn', cycle_billing_starts_on),
                   jsonb_build_object(
                       'multiCourse', multi_course_discount_percent, 'sibling', {to},
                       'dueDay', due_day_of_month, 'cycleBillingStartsOn', cycle_billing_starts_on),
                   now()
            FROM billing_settings WHERE sibling_discount_percent = {from};

            UPDATE billing_settings
            SET sibling_discount_percent = {to}, updated_by = NULL, updated_at = now()
            WHERE sibling_discount_percent = {from};
            """;
    }
}
