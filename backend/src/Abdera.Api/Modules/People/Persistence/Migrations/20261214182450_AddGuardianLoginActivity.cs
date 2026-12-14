using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Abdera.Api.Modules.People.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddGuardianLoginActivity : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "first_login_at",
                table: "guardians",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "last_login_at",
                table: "guardians",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "last_seen_at",
                table: "guardians",
                type: "timestamp with time zone",
                nullable: true);
            // AV: geçmiş girişler hiç kaydedilmedi; elde kanıtı olanları geriye dönük doldur.
            // Kullanılmış WhatsApp kodu ve velinin kendi şifre değişikliği girişin kanıtıdır.
            // Şifreyle girip hiçbir iz bırakmamış veli "giriş kaydı yok" görünür - uydurulmaz.
            migrationBuilder.Sql("""
                WITH evidence AS (
                    SELECT guardian_id, consumed_at AS at FROM guardian_login_codes WHERE consumed_at IS NOT NULL
                    UNION ALL
                    SELECT entity_id, created_at FROM audit_log
                    WHERE entity_type = 'Guardian'
                      AND action IN ('guardian.password_changed', 'guardian.password_set_with_code')
                ), span AS (
                    SELECT guardian_id, MIN(at) AS first_at, MAX(at) AS last_at FROM evidence GROUP BY guardian_id
                )
                UPDATE guardians g
                SET first_login_at = span.first_at, last_login_at = span.last_at, last_seen_at = span.last_at
                FROM span
                WHERE span.guardian_id = g.id;
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "first_login_at",
                table: "guardians");

            migrationBuilder.DropColumn(
                name: "last_login_at",
                table: "guardians");

            migrationBuilder.DropColumn(
                name: "last_seen_at",
                table: "guardians");
        }
    }
}
