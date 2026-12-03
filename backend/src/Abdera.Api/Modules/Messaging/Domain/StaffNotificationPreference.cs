using Abdera.Api.Modules.Auth.Domain;

namespace Abdera.Api.Modules.Messaging.Domain;

// docs/10-decisions.md AN - personelin (öğretmen/yönetici) hangi bildirimi hangi kanaldan
// alacağı. Ekran içi bildirim (zil) her zaman açıktır: kayıt odur ve yoklama sorusu ancak
// cevaplanınca kapanır. Tercih yalnızca DIŞ kanalları yönetir: WhatsApp ve (ders
// değişikliklerinde) e-posta.
public enum StaffAlertTopic
{
    // Ders saati değişti / ders iptal edildi / telafi planlandı / öğrencinin dersleri kaldırıldı.
    LessonChanges,
    // Bitmiş dersin yoklaması girilmedi - WhatsApp'ta Geldi/Gelmedi butonlarıyla cevaplanır.
    AttendanceMissing,
    // Veli "gelemiyor"/"gecikecek" dedi (docs/10-decisions.md AK). Yalnızca öğretmen.
    GuardianRsvp,
}

public static class StaffAlertTopics
{
    public static StaffAlertTopic? For(StaffNotificationType type) => type switch
    {
        StaffNotificationType.LessonMoved or StaffNotificationType.LessonCancelled or StaffNotificationType.MakeupScheduled
            => StaffAlertTopic.LessonChanges,
        StaffNotificationType.AttendanceMissing => StaffAlertTopic.AttendanceMissing,
        StaffNotificationType.GuardianRsvp => StaffAlertTopic.GuardianRsvp,
        _ => null,
    };

    // Rolün göreceği başlıklar. Veli yanıtı yöneticiye düşmez (RsvpStaffNotice yalnızca öğretmene).
    public static IReadOnlyList<StaffAlertTopic> AvailableFor(UserRole role) => role == UserRole.Admin
        ? [StaffAlertTopic.LessonChanges, StaffAlertTopic.AttendanceMissing]
        : [StaffAlertTopic.LessonChanges, StaffAlertTopic.AttendanceMissing, StaffAlertTopic.GuardianRsvp];

    // E-posta yalnızca ders değişikliğinde var (StaffNotifier.NotifyLessonStaffAsync).
    public static bool HasEmail(StaffAlertTopic topic) => topic == StaffAlertTopic.LessonChanges;

    // Satır yoksa geçerli olan. Öğretmen hepsini alır (veli yanıtı AK'den beri zaten gidiyordu).
    // Yönetici ders başına yoklama sorusunu yalnızca açıkça isterse alır: tüm okulun her dersi
    // için bir mesaj gürültü olur. E-posta, tercihten önceki davranış gibi açık.
    public static bool DefaultWhatsApp(UserRole role, StaffAlertTopic topic) =>
        !(role == UserRole.Admin && topic == StaffAlertTopic.AttendanceMissing);

    public static bool DefaultEmail(StaffAlertTopic topic) => HasEmail(topic);
}

public class StaffNotificationPreference
{
    public Guid Id { get; private set; }
    public Guid UserId { get; private set; }
    public StaffAlertTopic Topic { get; private set; }
    public bool WhatsAppEnabled { get; private set; }
    public bool EmailEnabled { get; private set; }
    public DateTimeOffset CreatedAt { get; private set; }
    public DateTimeOffset UpdatedAt { get; private set; }

    private StaffNotificationPreference() { }

    public static StaffNotificationPreference Create(Guid userId, StaffAlertTopic topic, bool whatsApp, bool email, DateTimeOffset now) => new()
    {
        Id = Guid.NewGuid(),
        UserId = userId,
        Topic = topic,
        WhatsAppEnabled = whatsApp,
        EmailEnabled = email && StaffAlertTopics.HasEmail(topic),
        CreatedAt = now,
        UpdatedAt = now,
    };

    public void Update(bool whatsApp, bool email, DateTimeOffset now)
    {
        WhatsAppEnabled = whatsApp;
        EmailEnabled = email && StaffAlertTopics.HasEmail(Topic);
        UpdatedAt = now;
    }
}
