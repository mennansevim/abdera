using Abdera.Api.Modules.Recap.Domain;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace Abdera.Api.Modules.Recap.Persistence;

public class RecapSettingsConfiguration : IEntityTypeConfiguration<RecapSettings>
{
    public void Configure(EntityTypeBuilder<RecapSettings> builder)
    {
        builder.ToTable("recap_settings");
        builder.HasKey(s => s.Id);
        builder.Property(s => s.Id).HasColumnName("id").ValueGeneratedNever();
        builder.Property(s => s.GuardianPeriod).HasColumnName("guardian_period").HasMaxLength(9);
        builder.Property(s => s.UpdatedBy).HasColumnName("updated_by");
        builder.Property(s => s.CreatedAt).HasColumnName("created_at");
        builder.Property(s => s.UpdatedAt).HasColumnName("updated_at");
    }
}
