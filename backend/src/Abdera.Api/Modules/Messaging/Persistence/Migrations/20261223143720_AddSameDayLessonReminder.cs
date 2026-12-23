using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Abdera.Api.Modules.Messaging.Persistence.Migrations
{
    // docs/10-decisions.md BA. Varsayılanlar bugünkü davranışı korur: yalnızca "dersten önce" açık.
    public partial class AddSameDayLessonReminder : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "before_lesson_reminder_enabled",
                table: "notification_automation_settings",
                type: "boolean",
                nullable: false,
                defaultValue: true);

            migrationBuilder.AddColumn<bool>(
                name: "same_day_reminder_enabled",
                table: "notification_automation_settings",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<TimeOnly>(
                name: "same_day_reminder_time",
                table: "notification_automation_settings",
                type: "time without time zone",
                nullable: false,
                defaultValue: new TimeOnly(12, 0, 0));
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "before_lesson_reminder_enabled",
                table: "notification_automation_settings");

            migrationBuilder.DropColumn(
                name: "same_day_reminder_enabled",
                table: "notification_automation_settings");

            migrationBuilder.DropColumn(
                name: "same_day_reminder_time",
                table: "notification_automation_settings");
        }
    }
}
