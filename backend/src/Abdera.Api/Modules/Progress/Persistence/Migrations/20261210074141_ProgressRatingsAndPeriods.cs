using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Abdera.Api.Modules.Progress.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class ProgressRatingsAndPeriods : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_progress_summaries_student_id_teacher_id",
                table: "progress_summaries");

            migrationBuilder.AddColumn<DateOnly>(
                name: "period_start",
                table: "progress_summaries",
                type: "date",
                nullable: false,
                defaultValue: new DateOnly(1, 1, 1));

            // Eski "ayda bir yenilenen tek yorum" satırları kaybolmaz (AS): her biri kapsadığı en yeni
            // notun ders gününe göre 4 haftalık dönemine yerleşir. Formül ProgressPeriod.StartFor ile
            // aynıdır (sabit pazartesi 2025-12-29, 28 günlük bloklar). Saat dilimi okulun yerel
            // takvimidir; migration yapılandırmayı okuyamadığı için burada sabit yazılır.
            migrationBuilder.Sql("""
                UPDATE progress_summaries
                SET period_start = DATE '2025-12-29'
                    + (FLOOR(((source_latest_note_at AT TIME ZONE 'Europe/Istanbul')::date - DATE '2025-12-29') / 28.0)::int * 28);
                """);

            migrationBuilder.AddColumn<int>(
                name: "rating",
                table: "lesson_notes",
                type: "integer",
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "IX_progress_summaries_student_id_teacher_id_period_start",
                table: "progress_summaries",
                columns: new[] { "student_id", "teacher_id", "period_start" },
                unique: true)
                .Annotation("Npgsql:NullsDistinct", false);

            migrationBuilder.AddCheckConstraint(
                name: "ck_lesson_notes_rating",
                table: "lesson_notes",
                sql: "rating IS NULL OR rating BETWEEN 1 AND 5");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_progress_summaries_student_id_teacher_id_period_start",
                table: "progress_summaries");

            migrationBuilder.DropCheckConstraint(
                name: "ck_lesson_notes_rating",
                table: "lesson_notes");

            // Eski şema öğrenci + kapsam başına tek satır tutar: geri dönerken her kapsamın en yeni
            // dönem yorumu kalır, diğerleri (yalnızca AI önbelleği, finansal/audit değil) silinir.
            migrationBuilder.Sql("""
                DELETE FROM progress_summaries p
                USING progress_summaries newer
                WHERE p.student_id = newer.student_id
                  AND p.teacher_id IS NOT DISTINCT FROM newer.teacher_id
                  AND (newer.period_start, newer.id) > (p.period_start, p.id);
                """);

            migrationBuilder.DropColumn(
                name: "period_start",
                table: "progress_summaries");

            migrationBuilder.DropColumn(
                name: "rating",
                table: "lesson_notes");

            migrationBuilder.CreateIndex(
                name: "IX_progress_summaries_student_id_teacher_id",
                table: "progress_summaries",
                columns: new[] { "student_id", "teacher_id" },
                unique: true)
                .Annotation("Npgsql:NullsDistinct", false);
        }
    }
}
