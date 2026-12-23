using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Abdera.Api.Modules.Messaging.Persistence.Migrations
{
    // docs/10-decisions.md BA8: ders günü hatırlatması hafta içi / hafta sonu ayrı saat.
    public partial class SplitWeekendLessonReminder : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<TimeOnly>(
                name: "weekend_reminder_time",
                table: "notification_automation_settings",
                type: "time without time zone",
                nullable: false,
                defaultValue: new TimeOnly(9, 0, 0));

            // Artık seçilemeyen değerler en yakın geçerli seçeneğe çekilir.
            migrationBuilder.Sql("""
                UPDATE notification_automation_settings SET lesson_reminder_minutes_before = 60
                WHERE lesson_reminder_minutes_before NOT IN (60, 120, 180, 240);
                UPDATE notification_automation_settings SET same_day_reminder_time = '12:00'
                WHERE same_day_reminder_time NOT IN ('09:00', '10:00', '11:00', '12:00');
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "weekend_reminder_time",
                table: "notification_automation_settings");
        }
    }
}
