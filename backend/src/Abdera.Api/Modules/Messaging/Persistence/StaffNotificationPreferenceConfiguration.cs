using Abdera.Api.Modules.Auth.Domain;
using Abdera.Api.Modules.Messaging.Domain;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace Abdera.Api.Modules.Messaging.Persistence;

public class StaffNotificationPreferenceConfiguration : IEntityTypeConfiguration<StaffNotificationPreference>
{
    public void Configure(EntityTypeBuilder<StaffNotificationPreference> builder)
    {
        builder.ToTable("staff_notification_preferences");
        builder.HasKey(preference => preference.Id);
        builder.Property(preference => preference.Id).HasColumnName("id");
        builder.Property(preference => preference.UserId).HasColumnName("user_id");
        builder.Property(preference => preference.Topic).HasColumnName("topic").HasConversion<string>().HasMaxLength(30);
        builder.Property(preference => preference.WhatsAppEnabled).HasColumnName("whatsapp_enabled");
        builder.Property(preference => preference.EmailEnabled).HasColumnName("email_enabled");
        builder.Property(preference => preference.CreatedAt).HasColumnName("created_at");
        builder.Property(preference => preference.UpdatedAt).HasColumnName("updated_at");

        // Kullanıcı başına başlık başına tek tercih.
        builder.HasIndex(preference => new { preference.UserId, preference.Topic }).IsUnique();

        // Kullanıcı (öğretmen kalıcı silinince hesabı da - PersonEraser) giderse tercihi de gider.
        builder.HasOne<User>().WithMany().HasForeignKey(preference => preference.UserId).OnDelete(DeleteBehavior.Cascade);
    }
}
