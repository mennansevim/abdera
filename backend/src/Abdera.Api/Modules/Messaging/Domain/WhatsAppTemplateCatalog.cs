namespace Abdera.Api.Modules.Messaging.Domain;

public enum WhatsAppTemplateAudience
{
    Guardian,
    Teacher,
    Staff, // öğretmen ve yönetici
}

// Mesaj Merkezi > Şablonlar ekranının (docs/10-decisions.md AO) "kim, ne zaman, nasıl görür"
// bilgisi. Gövde BURADA DEĞİL message_templates'tedir (tek kaynak, Meta'daki onaylı metnin
// aynısı - T1); burada Meta şablonunun gövde dışındaki parçaları (başlık, düğme yazıları),
// alıcı, gönderim anı ve önizleme/deneme için örnek değerler durur. Örnek değerler üretimdeki
// biçimle yazılır (NotificationMessageBuilder: tarih "09 Aralık 17:00", tutar "2.000,00").
// Yeni bir şablon eklendiğinde buraya da eklenir; WhatsAppTemplateCatalogTests eksikliği yakalar.
public static class WhatsAppTemplateCatalog
{
    public record Entry(
        string Name,
        string Title,
        WhatsAppTemplateAudience Audience,
        string WhenSent,
        string? Header,
        IReadOnlyList<string> Buttons,
        IReadOnlyDictionary<string, string> SampleValues);

    public static readonly IReadOnlyList<Entry> Entries =
    [
        new("lesson_reminder_rsvp", "Ders hatırlatması", WhatsAppTemplateAudience.Guardian,
            "Ders günü, Otomasyon sekmesinde seçilen saatlerde; veli uygulamadan ya da WhatsApp'tan yanıt verdiyse gitmez. Veli düğmeyle katılım durumunu bildirir; yanıt takvime işlenir.",
            null, ["Geliyor", "Biraz gecikeceğiz", "Gelemiyor"],
            new Dictionary<string, string>
            {
                ["guardian_name"] = "Ayşe",
                ["student_name"] = "Deniz Kaya",
                ["instrument"] = "Piyano",
                ["lesson_time"] = "09 Aralık 17:00",
                ["teacher_name"] = "Can Yılmaz",
            }),
        new("lesson_rescheduled", "Ders saati değişti", WhatsAppTemplateAudience.Guardian,
            "Bir dersin saati değiştiğinde ya da haftalık ders programı yeni gün/saate taşındığında.",
            null, [],
            new Dictionary<string, string>
            {
                ["guardian_name"] = "Ayşe",
                ["student_name"] = "Deniz Kaya",
                ["instrument"] = "Piyano",
                ["new_lesson_time"] = "Her Cuma 18:15 (ilk ders 11 Aralık)",
                ["teacher_name"] = "Can Yılmaz",
            }),
        new("makeup_approved", "Telafi dersi planlandı", WhatsAppTemplateAudience.Guardian,
            "Öğrenciye telafi dersi planlandığında.",
            null, [],
            new Dictionary<string, string>
            {
                ["guardian_name"] = "Ayşe",
                ["student_name"] = "Deniz Kaya",
                ["instrument"] = "Piyano",
                ["lesson_time"] = "11 Aralık 16:00",
                ["teacher_name"] = "Can Yılmaz",
            }),
        new("payment_reminder", "Aidat hatırlatması", WhatsAppTemplateAudience.Guardian,
            "Yönetici Aidatlar ekranındaki WhatsApp düğmesine bastığında. Kaydın ödenmemiş tüm dönemleri ve kalan toplam borcu yazılır. Sessiz saatte basılırsa pencere açılınca gider.",
            "Aidat Hatırlatması", [],
            new Dictionary<string, string>
            {
                ["guardian_name"] = "Ayşe",
                ["student_name"] = "Deniz Kaya",
                ["period"] = "2. ve 3.", // birebirde dönem numarası, grup dersinde "2026-12"; birden fazlaysa listelenir
                ["amount"] = "4.000,00", // açık dönemlerin kalan toplamı
                ["currency"] = "TRY",
            }),
        new("instrument_maintenance_reminder", "Enstrüman bakımı", WhatsAppTemplateAudience.Guardian,
            "Enstrümanın bakım zamanı geldiğinde.",
            null, [],
            new Dictionary<string, string>
            {
                ["guardian_name"] = "Ayşe",
                ["instrument"] = "Keman",
                ["maintenance_type"] = "tel değişimi",
            }),
        new(WhatsAppTemplateNames.GuardianWelcome, "Karşılama mesajı", WhatsAppTemplateAudience.Guardian,
            "Yeni veliye bir kez, giriş şifresi oluşturulduğunda. Şifre mesajda yazmaz.",
            null, [],
            new Dictionary<string, string>
            {
                ["guardian_name"] = "Ayşe",
            }),
        new(WhatsAppTemplateNames.TeacherRsvpAlert, "Veli yanıtı", WhatsAppTemplateAudience.Teacher,
            "Veli ders hatırlatmasına \"gelemiyor\" ya da \"gecikecek\" dediğinde dersin öğretmenine.",
            null, [],
            new Dictionary<string, string>
            {
                ["teacher_name"] = "Can",
                ["student_name"] = "Deniz Kaya",
                ["lesson_time"] = "9 Aralık Çarşamba 17:00",
                ["rsvp_answer"] = "gelemiyor",
            }),
        new(WhatsAppTemplateNames.StaffLessonChange, "Ders programı değişti", WhatsAppTemplateAudience.Staff,
            "Ders iptal edildiğinde, saati değiştiğinde ya da telafi planlandığında; dersin öğretmenine ve yöneticilere (işlemi yapan hariç). Bildirimlerim'den kapatılabilir.",
            null, [],
            new Dictionary<string, string>
            {
                ["staff_name"] = "Can",
                ["change_title"] = "Ders saati değişti",
                ["change_details"] = "Deniz Kaya · 9 Aralık Çarşamba 17:00 → 10 Aralık Perşembe 16:00",
            }),
        new(WhatsAppTemplateNames.StaffAttendanceCheck, "Yoklama sorusu", WhatsAppTemplateAudience.Teacher,
            "Ders bitip yoklaması girilmediğinde yalnızca dersin öğretmenine. Düğmeye basınca yoklama Abdera'ya işlenir.",
            null, ["Geldi", "Gelmedi"],
            new Dictionary<string, string>
            {
                ["staff_name"] = "Can",
                ["student_name"] = "Deniz Kaya",
                ["lesson_time"] = "9 Aralık Çarşamba 17:00",
                ["instrument"] = "Piyano",
            }),
    ];

    public static Entry? Find(string? name) => Entries.FirstOrDefault(entry => entry.Name == name);

    // Panelde değişken kutularının başlığı.
    public static string VariableLabel(string name) => name switch
    {
        "guardian_name" => "Veli adı",
        "student_name" => "Öğrenci",
        "instrument" => "Enstrüman",
        "lesson_time" => "Ders zamanı",
        "new_lesson_time" => "Yeni ders zamanı",
        "teacher_name" => "Öğretmen",
        "period" => "Dönem",
        "amount" => "Tutar",
        "currency" => "Para birimi",
        "maintenance_type" => "Bakım türü",
        "rsvp_answer" => "Veli yanıtı",
        "staff_name" => "Personel adı",
        "change_title" => "Değişiklik",
        "change_details" => "Ayrıntı",
        _ => name,
    };
}

// Deneme mesajının düğmeleri bu sabit payload'la gider: gerçek bir dersin imzalı payload'ı
// denemede yoklama/katılım yazardı. Webhook bunu her şeyden önce yakalar, hiçbir kayda dokunmaz
// ve "düğme çalışıyor" diye yanıtlar - gelen webhook zincirinin (Meta aboneliği dahil) uçtan uca
// denemesi olur.
public static class WhatsAppTestButtonPayload
{
    public const string Value = "abdera_template_test";
}
