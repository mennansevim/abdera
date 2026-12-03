namespace Abdera.Api.Modules.Messaging.Domain;

// Personel WhatsApp job'larının ortak sabitleri (docs/10-decisions.md AN).
public static class StaffNotificationJobs
{
    // Job'ın referansı alıcının ekran içi bildirim satırıdır (staff_notifications.id).
    public const string ReferenceType = "staff_notification";
}

// staff_attendance_check şablonunun quick-reply butonları. İmza şeması veli RSVP butonuyla
// aynıdır (WhatsApp__PayloadSigningKey ile HMAC, docs/06-whatsapp.md "Buton payload güvenliği"):
// imza dersin id'sini ve seçilen yoklamayı bağlar. Butona KİMİN bastığını kanıtlamaz - webhook
// gönderen numaranın o dersin öğretmenine ya da bir yöneticiye ait olduğunu ayrıca doğrular.
public static class AttendanceButtonPayload
{
    public const string PresentAction = "attendance_present";
    public const string AbsentAction = "attendance_absent";

    // Buton sırası Meta'daki şablonla birebir: index 0 = Geldi, index 1 = Gelmedi.
    public static IReadOnlyList<string> SignAll(Guid lessonId, string signingKey) =>
    [
        RsvpButtonPayload.Sign(PresentAction, lessonId, signingKey),
        RsvpButtonPayload.Sign(AbsentAction, lessonId, signingKey),
    ];

    public static bool IsAttendanceAction(string action) => action is PresentAction or AbsentAction;
}
