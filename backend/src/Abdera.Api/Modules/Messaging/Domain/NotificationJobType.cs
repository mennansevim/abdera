namespace Abdera.Api.Modules.Messaging.Domain;

// docs/03-erd.md - Messaging > notification_jobs.type. Veritabanında adıyla saklanır. Buraya
// yalnızca bir use-case'in gerçekten ürettiği tip eklenir (docs/10-decisions.md BG2).
public enum NotificationJobType
{
    LessonReminder,
    LessonRescheduled,
    MakeupApproved,
    PaymentReminder,
    InstrumentMaintenance,
    // Haftalık ders programı (lesson_series) yeni gün/saate taşındı. Referans YENİ seridir
    // (reference_type="lesson_series"): her taşıma yeni bir seri açtığı için doğal idempotency
    // anahtarı. Olay tetiklemeli, sessiz saate tabi değil. Meta'da onaylı lesson_rescheduled
    // şablonuyla gider (NotificationMessageBuilder.BuildScheduleChangeMessageAsync).
    LessonScheduleChanged,
    // Veli "gelemiyor"/"gecikecek" dedi (ya da olumsuz yanıtını "geliyor"a çevirdi): dersin
    // öğretmenine WhatsApp (docs/10-decisions.md AK). Alıcı veli DEĞİL öğretmendir
    // (teachers.phone_number). Referans ders (reference_type="lesson"): ders başına tek satır,
    // yanıt yeniden değişince aynı satır yeniden kuyruğa alınır; ders iptal/taşınınca A4 ile iptal.
    // Olay tetiklemeli, sessiz saate tabi değil. Mesaj gönderim anındaki yanıtı yazar.
    TeacherRsvpAlert,
    // Personele (öğretmen/yönetici) ders değişikliği: saat değişti, iptal, telafi planlandı
    // (docs/10-decisions.md AN). Referans alıcının ekran içi bildirim satırıdır
    // (reference_type="staff_notification"): o satır zaten (kullanıcı, olay) başına tek olduğu için
    // A5 anahtarı bir olayın birden fazla alıcısını taşıyabilir. Olay tetiklemeli, sessiz saate tabi değil.
    StaffLessonChange,
    // Bitmiş dersin yoklaması girilmedi: Geldi/Gelmedi butonlu soru (AN). Referans yine ekran
    // içi soru satırı. Ders bitişinden bir süre sonra gider; o arada yoklama girilirse ya da
    // tercih kapanırsa gönderim anında iptal olur. Okul işi zamanlaması - sessiz saate tabi.
    StaffAttendanceCheck,
    // Ders günü sabit saatte giden veli hatırlatması (docs/10-decisions.md BA). LessonReminder
    // "dersten N dakika önce"dir. Ayrı tip olduğu için A5 anahtarı ders başına ikisine de izin verir.
    // İçerik ve şablon LessonReminder ile aynıdır.
    LessonReminderSameDay,
    // Yeni velinin karşılama mesajı (docs/10-decisions.md R2, BK). Kuyruktan değil, giriş şifresi
    // üretilirken doğrudan gönderilir (GuardianWelcomeSender); satır sonucu Mesaj Merkezi'nde
    // göstermek içindir. Referans velidir (reference_type="guardian"): veli başına tek satır.
    // Kuyruğa yalnızca başarısız satırda "Yeniden dene" ile girer.
    GuardianWelcome,
}

// Alıcısı veli olmayan job tipleri. Dispatcher bunlarda veli/rıza aramaz, alıcının aktif bir
// personel (öğretmen ya da yönetici) olduğunu doğrular; whatsapp_messages (veli konuşma
// geçmişi) satırı yazılmaz.
public static class NotificationJobRecipients
{
    // Dizi, veritabanı sorgusunda da kullanılabilsin diye.
    public static readonly NotificationJobType[] StaffTypes =
        [NotificationJobType.TeacherRsvpAlert, NotificationJobType.StaffLessonChange, NotificationJobType.StaffAttendanceCheck];

    public static bool IsStaff(NotificationJobType type) => StaffTypes.Contains(type);
}

public enum NotificationJobStatus
{
    Pending,
    Processing,
    Sent,
    Failed,
    Cancelled,
}
