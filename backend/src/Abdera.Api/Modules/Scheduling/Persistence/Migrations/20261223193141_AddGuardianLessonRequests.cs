using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Abdera.Api.Modules.Scheduling.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddGuardianLessonRequests : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "guardian_lesson_requests",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    guardian_id = table.Column<Guid>(type: "uuid", nullable: false),
                    student_id = table.Column<Guid>(type: "uuid", nullable: false),
                    kind = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    lesson_id = table.Column<Guid>(type: "uuid", nullable: true),
                    makeup_credit_id = table.Column<Guid>(type: "uuid", nullable: true),
                    teacher_id = table.Column<Guid>(type: "uuid", nullable: true),
                    instrument_id = table.Column<Guid>(type: "uuid", nullable: true),
                    proposed_start_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    proposed_end_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    note = table.Column<string>(type: "character varying(300)", maxLength: 300, nullable: true),
                    status = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    decided_by = table.Column<Guid>(type: "uuid", nullable: true),
                    decision_note = table.Column<string>(type: "character varying(300)", maxLength: 300, nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    resolved_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_guardian_lesson_requests", x => x.id);
                    table.CheckConstraint("CK_guardian_lesson_requests_shape", "(kind = 'Cancel' AND lesson_id IS NOT NULL AND makeup_credit_id IS NULL AND proposed_start_at IS NULL AND proposed_end_at IS NULL)\nOR (kind = 'Makeup' AND lesson_id IS NULL AND makeup_credit_id IS NOT NULL AND teacher_id IS NOT NULL\n    AND instrument_id IS NOT NULL AND proposed_start_at IS NOT NULL AND proposed_end_at > proposed_start_at)");
                    table.ForeignKey(
                        name: "FK_guardian_lesson_requests_guardians_guardian_id",
                        column: x => x.guardian_id,
                        principalTable: "guardians",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_guardian_lesson_requests_lessons_lesson_id",
                        column: x => x.lesson_id,
                        principalTable: "lessons",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_guardian_lesson_requests_makeup_credits_makeup_credit_id",
                        column: x => x.makeup_credit_id,
                        principalTable: "makeup_credits",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_guardian_lesson_requests_students_student_id",
                        column: x => x.student_id,
                        principalTable: "students",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_guardian_lesson_requests_teachers_teacher_id",
                        column: x => x.teacher_id,
                        principalTable: "teachers",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_guardian_lesson_requests_guardian_id",
                table: "guardian_lesson_requests",
                column: "guardian_id");

            migrationBuilder.CreateIndex(
                name: "ix_guardian_lesson_requests_one_pending_credit",
                table: "guardian_lesson_requests",
                column: "makeup_credit_id",
                unique: true,
                filter: "status = 'Pending'");

            migrationBuilder.CreateIndex(
                name: "ix_guardian_lesson_requests_one_pending_lesson",
                table: "guardian_lesson_requests",
                column: "lesson_id",
                unique: true,
                filter: "status = 'Pending'");

            migrationBuilder.CreateIndex(
                name: "IX_guardian_lesson_requests_status",
                table: "guardian_lesson_requests",
                column: "status");

            migrationBuilder.CreateIndex(
                name: "IX_guardian_lesson_requests_student_id_created_at",
                table: "guardian_lesson_requests",
                columns: new[] { "student_id", "created_at" });

            migrationBuilder.CreateIndex(
                name: "IX_guardian_lesson_requests_teacher_id",
                table: "guardian_lesson_requests",
                column: "teacher_id");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "guardian_lesson_requests");
        }
    }
}
