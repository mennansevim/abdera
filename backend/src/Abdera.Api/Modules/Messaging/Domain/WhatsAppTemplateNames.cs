namespace Abdera.Api.Modules.Messaging.Domain;

// Modüller arası paylaşılan şablon adları. Yalnızca birden fazla modülün bilmesi gereken adlar
// buradadır; bildirim job'larının şablonları NotificationMessageBuilder'da kalır.
public static class WhatsAppTemplateNames
{
    // Öğrenci ilk kaydedildiğinde veliye giden tek seferlik karşılama mesajı: panel adresi ve
    // "şifrenizi okul yönetiminden öğrenebilirsiniz". Şifre İÇERMEZ, bu yüzden Utility
    // kategorisinde onaylanır. Onay kapalıyken de bir kez gider - bkz. ConsentGatedWhatsAppClient (R2).
    public const string GuardianWelcome = "welcome_student";

    // Veli yanıtı (gelemiyor/gecikecek) dersin öğretmenine. Veliye değil öğretmene gider; onay
    // kapısındaki öğretmen istisnası yalnızca bu şablona açıktır (docs/10-decisions.md AK).
    public const string TeacherRsvpAlert = "teacher_rsvp_alert";

    // Personele ders değişikliği (saat/iptal/telafi) - docs/10-decisions.md AN.
    public const string StaffLessonChange = "staff_lesson_change";

    // Personele yoklama sorusu, Geldi/Gelmedi quick-reply butonlu - AN.
    public const string StaffAttendanceCheck = "staff_attendance_check";

    // Onay kapısında (ConsentGatedWhatsAppClient) veli rızası yerine "alıcı aktif personel mi"
    // sorulan şablonlar. Yeni bir personel şablonu eklemek bu listeye eklemektir.
    public static readonly IReadOnlySet<string> StaffTemplates = new HashSet<string>
    {
        TeacherRsvpAlert,
        StaffLessonChange,
        StaffAttendanceCheck,
    };
}
