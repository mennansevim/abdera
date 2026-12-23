using Abdera.Api.Modules.Billing.Domain;
using Abdera.Api.Modules.People.Domain;
using Abdera.Api.Modules.Scheduling.Domain;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace Abdera.Api.Modules.Scheduling.Persistence;

public class GuardianLessonRequestConfiguration : IEntityTypeConfiguration<GuardianLessonRequest>
{
    public const string OnePendingPerLesson = "ix_guardian_lesson_requests_one_pending_lesson";
    public const string OnePendingPerCredit = "ix_guardian_lesson_requests_one_pending_credit";

    public void Configure(EntityTypeBuilder<GuardianLessonRequest> builder)
    {
        builder.ToTable("guardian_lesson_requests", table => table.HasCheckConstraint(
            "CK_guardian_lesson_requests_shape",
            """
            (kind = 'Cancel' AND lesson_id IS NOT NULL AND makeup_credit_id IS NULL AND proposed_start_at IS NULL AND proposed_end_at IS NULL)
            OR (kind = 'Makeup' AND lesson_id IS NULL AND makeup_credit_id IS NOT NULL AND teacher_id IS NOT NULL
                AND instrument_id IS NOT NULL AND proposed_start_at IS NOT NULL AND proposed_end_at > proposed_start_at)
            """));
        builder.HasKey(r => r.Id);
        builder.Property(r => r.Id).HasColumnName("id");
        builder.Property(r => r.GuardianId).HasColumnName("guardian_id");
        builder.Property(r => r.StudentId).HasColumnName("student_id");
        builder.Property(r => r.Kind).HasColumnName("kind").HasConversion<string>().HasMaxLength(20);
        builder.Property(r => r.LessonId).HasColumnName("lesson_id");
        builder.Property(r => r.MakeupCreditId).HasColumnName("makeup_credit_id");
        builder.Property(r => r.TeacherId).HasColumnName("teacher_id");
        builder.Property(r => r.InstrumentId).HasColumnName("instrument_id");
        builder.Property(r => r.ProposedStartAt).HasColumnName("proposed_start_at");
        builder.Property(r => r.ProposedEndAt).HasColumnName("proposed_end_at");
        builder.Property(r => r.Note).HasColumnName("note").HasMaxLength(GuardianLessonRequest.NoteMaxLength);
        builder.Property(r => r.Status).HasColumnName("status").HasConversion<string>().HasMaxLength(20);
        builder.Property(r => r.DecidedBy).HasColumnName("decided_by");
        builder.Property(r => r.DecisionNote).HasColumnName("decision_note").HasMaxLength(GuardianLessonRequest.NoteMaxLength);
        builder.Property(r => r.CreatedAt).HasColumnName("created_at");
        builder.Property(r => r.UpdatedAt).HasColumnName("updated_at");
        builder.Property(r => r.ResolvedAt).HasColumnName("resolved_at");

        builder.HasIndex(r => r.Status);
        builder.HasIndex(r => new { r.StudentId, r.CreatedAt });

        // Aynı ders ya da aynı telafi hakkı için aynı anda tek bekleyen talep: iki veli aynı dersi
        // iptal etmek istediğinde okul iki kez karar vermek zorunda kalmasın.
        builder.HasIndex(r => r.LessonId).IsUnique()
            .HasFilter("status = 'Pending'").HasDatabaseName(OnePendingPerLesson);
        builder.HasIndex(r => r.MakeupCreditId).IsUnique()
            .HasFilter("status = 'Pending'").HasDatabaseName(OnePendingPerCredit);

        // Hepsi cascade: pasife alma gelecek dersleri satır olarak siler (FutureLessonRemoval), derse
        // bağlı eski bir ret kaydı bunu engellememeli. Kararın kalıcı izi audit_log'dadır.
        builder.HasOne<Student>().WithMany().HasForeignKey(r => r.StudentId).OnDelete(DeleteBehavior.Cascade);
        builder.HasOne<Guardian>().WithMany().HasForeignKey(r => r.GuardianId).OnDelete(DeleteBehavior.Cascade);
        builder.HasOne<Lesson>().WithMany().HasForeignKey(r => r.LessonId).OnDelete(DeleteBehavior.Cascade);
        builder.HasOne<MakeupCredit>().WithMany().HasForeignKey(r => r.MakeupCreditId).OnDelete(DeleteBehavior.Cascade);
        builder.HasOne<Teacher>().WithMany().HasForeignKey(r => r.TeacherId).OnDelete(DeleteBehavior.Cascade);
    }
}
