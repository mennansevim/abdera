using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Abdera.Api.Persistence.Migrations
{
    // docs/10-decisions.md AN: personele (öğretmen/yönetici) WhatsApp bildirimleri. users.phone_number
    // yöneticinin numarası (öğretmeninki künyede, AK2); staff_notification_preferences kişinin
    // hangi başlığı hangi kanaldan alacağı (satır yoksa varsayılan). Şablon gövdeleri
    // docs/06-whatsapp.md'deki metin - Meta onayı bekler (D2).
    /// <inheritdoc />
    public partial class AddStaffWhatsAppNotifications : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "phone_number",
                table: "users",
                type: "character varying(20)",
                maxLength: 20,
                nullable: true);

            migrationBuilder.CreateTable(
                name: "staff_notification_preferences",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    topic = table.Column<string>(type: "character varying(30)", maxLength: 30, nullable: false),
                    whatsapp_enabled = table.Column<bool>(type: "boolean", nullable: false),
                    email_enabled = table.Column<bool>(type: "boolean", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_staff_notification_preferences", x => x.id);
                    table.ForeignKey(
                        name: "FK_staff_notification_preferences_users_user_id",
                        column: x => x.user_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_staff_notification_preferences_user_id_topic",
                table: "staff_notification_preferences",
                columns: new[] { "user_id", "topic" },
                unique: true);

            migrationBuilder.Sql("""
                INSERT INTO message_templates (id, name, language, body, is_active) VALUES
                (gen_random_uuid(), 'staff_lesson_change', 'tr', E'🔔 Ders programı bildirimi\n\nMerhaba {{staff_name}},\n\nDers programında bir değişiklik oldu.\n\n{{change_title}}\n{{change_details}}\n\nAyrıntıları Abdera''da ders programında görebilirsiniz.', true),
                (gen_random_uuid(), 'staff_attendance_check', 'tr', E'📋 Yoklama\n\nMerhaba {{staff_name}},\n\n{{student_name}} öğrencinizin {{lesson_time}} tarihli {{instrument}} dersi sona erdi. Öğrenci derse geldi mi?\n\nAşağıdan seçtiğinizde yoklama Abdera''ya işlenir.', true)
                ON CONFLICT (name) DO NOTHING;
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("DELETE FROM message_templates WHERE name IN ('staff_lesson_change', 'staff_attendance_check');");

            migrationBuilder.DropTable(
                name: "staff_notification_preferences");

            migrationBuilder.DropColumn(
                name: "phone_number",
                table: "users");
        }
    }
}
