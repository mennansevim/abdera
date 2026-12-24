using Abdera.Api.Modules.Attendance.Domain;
using Abdera.Api.Modules.Billing.Domain;
using Abdera.Api.Modules.Messaging.Domain;
using Abdera.Api.Modules.Scheduling.Domain;
using Abdera.Api.Shared;
using Microsoft.EntityFrameworkCore;

namespace Abdera.Api.Modules.Messaging.Features;

// ButtonPayloads yalnızca lesson_reminder_rsvp için doldurulur (imzalı/opak referans -
// docs/06-whatsapp.md "Buton payload güvenliği"). Meta Cloud API'de quick-reply butonlarının
// payload'ı gönderim anında template'in "button" component'i üzerinden override edilir; sıra
// önemlidir (index 0/1/2 = Evet / Geç kalacağım / Hayır).
public record BuiltMessage(string TemplateName, IReadOnlyDictionary<string, string> Parameters, IReadOnlyList<string>? ButtonPayloads = null);

// NotificationJob'ın tipine ve reference_id'sine bakarak hangi şablonun hangi parametrelerle
// gönderileceğini çözer. docs/06-whatsapp.md lesson_reminder_rsvp'nin tam gövdesini veriyor;
// diğer üçü (lesson_rescheduled, makeup_approved, payment_reminder) aynı D2 mantığıyla -
// Fake ile geliştirilip Meta onayını paralel bekleyen - kendi şablonlarımız.
public static class NotificationMessageBuilder
{
    public static async Task<BuiltMessage?> BuildAsync(NotificationJob job, AbderaDbContext db, IClock clock, IConfiguration config)
    {
        return job.Type switch
        {
            NotificationJobType.LessonReminder or NotificationJobType.LessonReminderSameDay => await BuildLessonMessageAsync(job, "lesson_reminder_rsvp", db, clock, config),
            NotificationJobType.LessonRescheduled => await BuildLessonMessageAsync(job, "lesson_rescheduled", db, clock, config),
            NotificationJobType.MakeupApproved => await BuildLessonMessageAsync(job, "makeup_approved", db, clock, config),
            NotificationJobType.PaymentReminder => await BuildPaymentMessageAsync(job, db, clock),
            NotificationJobType.InstrumentMaintenance => await BuildMaintenanceMessageAsync(job, db),
            NotificationJobType.LessonScheduleChanged => await BuildScheduleChangeMessageAsync(job, db, clock),
            NotificationJobType.TeacherRsvpAlert => await BuildTeacherRsvpAlertAsync(job, db, clock),
            NotificationJobType.StaffLessonChange => await BuildStaffLessonChangeAsync(job, db),
            NotificationJobType.StaffAttendanceCheck => await BuildStaffAttendanceCheckAsync(job, db, clock, config),
            NotificationJobType.GuardianWelcome => await BuildWelcomeMessageAsync(job, db),
            _ => null,
        };
    }

    private static async Task<BuiltMessage?> BuildWelcomeMessageAsync(NotificationJob job, AbderaDbContext db)
    {
        var guardian = await db.Guardians.SingleOrDefaultAsync(g => g.Id == job.ReferenceId);
        return guardian is null ? null : BuildWelcome(guardian.FirstName);
    }

    public static BuiltMessage BuildWelcome(string guardianFirstName) =>
        new(WhatsAppTemplateNames.GuardianWelcome, new Dictionary<string, string> { ["guardian_name"] = guardianFirstName });

    // Öğretmene giden veli yanıtı (AK). Yanıt job açıldığı andaki değil GÖNDERİM anındaki
    // durumdur: veli bir dakika içinde fikir değiştirdiyse öğretmen son hali okur. Birden fazla
    // velinin yanıtı varsa en son verilen sayılır. Yanıt artık yoksa (Unknown) mesaj kurulmaz.
    private static async Task<BuiltMessage?> BuildTeacherRsvpAlertAsync(NotificationJob job, AbderaDbContext db, IClock clock)
    {
        var lesson = await db.Lessons.SingleOrDefaultAsync(l => l.Id == job.ReferenceId);
        if (lesson is null) return null;

        var response = await db.LessonRsvps
            .Where(r => r.LessonId == lesson.Id && r.RespondedAt != null)
            .OrderByDescending(r => r.RespondedAt)
            .Select(r => (RsvpResponse?)r.Response)
            .FirstOrDefaultAsync();
        var answer = response switch
        {
            RsvpResponse.NotAttending => "gelemiyor",
            RsvpResponse.AttendingLate => "biraz gecikecek",
            RsvpResponse.Attending => "geliyor (önceki yanıtını değiştirdi)",
            _ => null,
        };
        if (answer is null) return null;

        var student = await db.Students.SingleAsync(s => s.Id == lesson.StudentId);
        var teacher = await db.Teachers.SingleAsync(t => t.Id == lesson.TeacherId);
        // Öğretmene görünen metin: tr-TR bilinçli (bkz. BuildPaymentMessageAsync notu).
        var lessonTime = clock.ToSchoolLocal(lesson.StartAt)
            .ToString("d MMMM dddd HH:mm", new System.Globalization.CultureInfo("tr-TR"));

        return new BuiltMessage(WhatsAppTemplateNames.TeacherRsvpAlert, new Dictionary<string, string>
        {
            ["teacher_name"] = teacher.FirstName,
            ["student_name"] = $"{student.FirstName} {student.LastName}",
            ["lesson_time"] = lessonTime,
            ["rsvp_answer"] = answer,
        });
    }

    // AN: ders değişikliği personele. Metin ekran içi satırdan gelir - zil, e-posta ve WhatsApp aynı
    // cümleyi söyler. Meta değişkeni satır sonu içeremez; satır metinleri zaten tek satır.
    private static async Task<BuiltMessage?> BuildStaffLessonChangeAsync(NotificationJob job, AbderaDbContext db)
    {
        var notification = await db.StaffNotifications.AsNoTracking().SingleOrDefaultAsync(item => item.Id == job.ReferenceId);
        if (notification is null) return null;

        return new BuiltMessage(WhatsAppTemplateNames.StaffLessonChange, new Dictionary<string, string>
        {
            ["staff_name"] = await StaffFirstNameAsync(db, notification.UserId),
            ["change_title"] = notification.Title,
            ["change_details"] = notification.Body,
        });
    }

    // AN: yoklama sorusu. Gönderim anında ders hâlâ yoklama bekliyor olmalı - arada zilden ya da
    // ders notundan girildiyse, ders iptal edildiyse mesaj kurulmaz (dispatcher job'ı iptal eder).
    private static async Task<BuiltMessage?> BuildStaffAttendanceCheckAsync(NotificationJob job, AbderaDbContext db, IClock clock, IConfiguration config)
    {
        var notification = await db.StaffNotifications.AsNoTracking().SingleOrDefaultAsync(item => item.Id == job.ReferenceId);
        if (notification is null || notification.ReadAt is not null) return null;

        var lesson = await db.Lessons.AsNoTracking().SingleOrDefaultAsync(item => item.Id == notification.ReferenceId);
        if (lesson is null || lesson.Status is not (LessonStatus.Normal or LessonStatus.Makeup)) return null;
        if (await db.LessonAttendances.AnyAsync(attendance => attendance.LessonId == lesson.Id)) return null;

        var student = await db.Students.AsNoTracking().SingleAsync(item => item.Id == lesson.StudentId);
        var instrument = await db.Instruments.AsNoTracking().SingleAsync(item => item.Id == lesson.InstrumentId);
        // Personele görünen metin: tr-TR bilinçli (bkz. BuildPaymentMessageAsync notu).
        var lessonTime = clock.ToSchoolLocal(lesson.StartAt)
            .ToString("d MMMM dddd HH:mm", new System.Globalization.CultureInfo("tr-TR"));

        return new BuiltMessage(WhatsAppTemplateNames.StaffAttendanceCheck, new Dictionary<string, string>
        {
            ["staff_name"] = await StaffFirstNameAsync(db, notification.UserId),
            ["student_name"] = $"{student.FirstName} {student.LastName}",
            ["instrument"] = instrument.Name,
            ["lesson_time"] = lessonTime,
        }, AttendanceButtonPayload.SignAll(lesson.Id, config["WhatsApp:PayloadSigningKey"] ?? ""));
    }

    // Selamlamadaki ad: öğretmen hesabında künyedeki ad, yöneticide seçtiği görünen ad
    // (yoksa e-postanın @ öncesi). Meta boş değişkeni reddeder - hiçbir yolda boş dönmez.
    private static async Task<string> StaffFirstNameAsync(AbderaDbContext db, Guid userId)
    {
        var teacherName = await db.Teachers.AsNoTracking()
            .Where(teacher => teacher.UserId == userId)
            .Select(teacher => teacher.FirstName)
            .SingleOrDefaultAsync();
        if (!string.IsNullOrWhiteSpace(teacherName)) return teacherName;

        var user = await db.Users.AsNoTracking()
            .Where(item => item.Id == userId)
            .Select(item => new { item.DisplayName, item.Email })
            .SingleOrDefaultAsync();
        if (!string.IsNullOrWhiteSpace(user?.DisplayName)) return user.DisplayName.Split(' ')[0];
        return user?.Email.Split('@')[0] is { Length: > 0 } local ? local : "Merhaba";
    }

    private static async Task<BuiltMessage?> BuildMaintenanceMessageAsync(NotificationJob job, AbderaDbContext db)
    {
        var reminder = await db.InstrumentMaintenanceReminders.SingleOrDefaultAsync(item => item.Id == job.ReferenceId);
        if (reminder is null) return null;
        var setting = await db.InstrumentMaintenanceSettings.SingleAsync(item => item.Id == reminder.SettingId);
        var instrument = await db.Instruments.SingleAsync(item => item.Id == setting.InstrumentId);
        var guardian = await db.Guardians.SingleAsync(item => item.Id == reminder.GuardianId);
        return new BuiltMessage("instrument_maintenance_reminder", new Dictionary<string, string>
        {
            ["guardian_name"] = guardian.FirstName,
            ["instrument"] = instrument.Name,
            ["maintenance_type"] = setting.MaintenanceType,
        });
    }

    // Haftalık program taşındı. Ayrı bir şablon onaylatmamak için Meta'da onaylı
    // lesson_rescheduled kullanılır; tek yer tutucusu new_lesson_time haftalık bilgiyi taşır:
    // "Yeni saat: Her Cuma 18:15 (ilk ders 2 Ekim)". İlk ders, yeni programın gönderim
    // anından sonraki ilk dersidir; henüz ders üretilmemişse (tatil, izin) programın
    // başlangıç tarihi yazılır. Meta değişkeni satır sonu içeremez - metin tek satır kalır.
    private static async Task<BuiltMessage?> BuildScheduleChangeMessageAsync(NotificationJob job, AbderaDbContext db, IClock clock)
    {
        var series = await db.LessonSeries.SingleOrDefaultAsync(s => s.Id == job.ReferenceId);
        if (series is null) return null;

        var enrollment = await db.Enrollments.SingleAsync(e => e.Id == series.EnrollmentId);
        var student = await db.Students.SingleAsync(s => s.Id == enrollment.StudentId);
        var teacher = await db.Teachers.SingleAsync(t => t.Id == enrollment.TeacherId);
        var instrument = await db.Instruments.SingleAsync(i => i.Id == enrollment.InstrumentId);
        var guardian = await db.Guardians.SingleAsync(g => g.PhoneNumber == job.RecipientPhoneNumber);

        var now = clock.UtcNow;
        var firstLessonStart = await db.Lessons
            .Where(l => l.LessonSeriesId == series.Id && l.Status == LessonStatus.Normal && l.StartAt > now)
            .OrderBy(l => l.StartAt)
            .Select(l => (DateTimeOffset?)l.StartAt)
            .FirstOrDefaultAsync();

        // Veliye görünen metin: tr-TR bilinçli (bkz. BuildPaymentMessageAsync notu).
        var turkishCulture = new System.Globalization.CultureInfo("tr-TR");
        var firstLesson = firstLessonStart is { } start
            ? clock.ToSchoolLocal(start).ToString("d MMMM", turkishCulture)
            : series.EffectiveFrom.ToString("d MMMM", turkishCulture);
        var weekly = $"Her {turkishCulture.DateTimeFormat.GetDayName(series.DayOfWeek)} {series.StartTime.ToString("HH:mm", turkishCulture)}";

        return new BuiltMessage("lesson_rescheduled", new Dictionary<string, string>
        {
            ["guardian_name"] = guardian.FirstName,
            ["student_name"] = $"{student.FirstName} {student.LastName}",
            ["instrument"] = instrument.Name,
            ["new_lesson_time"] = $"{weekly} (ilk ders {firstLesson})",
            ["teacher_name"] = $"{teacher.FirstName} {teacher.LastName}",
        });
    }

    private static async Task<BuiltMessage?> BuildLessonMessageAsync(NotificationJob job, string templateName, AbderaDbContext db, IClock clock, IConfiguration config)
    {
        var lesson = await db.Lessons.SingleOrDefaultAsync(l => l.Id == job.ReferenceId);
        if (lesson is null) return null;

        var student = await db.Students.SingleAsync(s => s.Id == lesson.StudentId);
        var teacher = await db.Teachers.SingleAsync(t => t.Id == lesson.TeacherId);
        var instrument = await db.Instruments.SingleAsync(i => i.Id == lesson.InstrumentId);
        var guardian = await db.Guardians.SingleAsync(g => g.PhoneNumber == job.RecipientPhoneNumber);

        var localStart = clock.ToSchoolLocal(lesson.StartAt);
        var parameters = new Dictionary<string, string>
        {
            ["guardian_name"] = guardian.FirstName,
            ["student_name"] = $"{student.FirstName} {student.LastName}",
            ["instrument"] = instrument.Name,
            ["lesson_time"] = localStart.ToString("dd MMMM HH:mm", new System.Globalization.CultureInfo("tr-TR")),
            ["new_lesson_time"] = localStart.ToString("dd MMMM HH:mm", new System.Globalization.CultureInfo("tr-TR")),
            ["teacher_name"] = $"{teacher.FirstName} {teacher.LastName}",
        };

        IReadOnlyList<string>? buttonPayloads = null;
        if (templateName == "lesson_reminder_rsvp")
        {
            var signingKey = config["WhatsApp:PayloadSigningKey"] ?? "";
            var settings = await NotificationAutomationSettings.GetCurrentAsync(db);
            var actions = settings.AllowAttendingLateResponse
                ? new[] { RsvpButtonPayload.AttendingAction, RsvpButtonPayload.AttendingLateAction, RsvpButtonPayload.NotAttendingAction }
                : new[] { RsvpButtonPayload.AttendingAction, RsvpButtonPayload.NotAttendingAction };
            buttonPayloads = actions.Select(action => RsvpButtonPayload.Sign(action, lesson.Id, signingKey)).ToList();
        }

        return new BuiltMessage(templateName, parameters, buttonPayloads);
    }

    private static async Task<BuiltMessage?> BuildPaymentMessageAsync(NotificationJob job, AbderaDbContext db, IClock clock)
    {
        var receivable = await db.Receivables.SingleOrDefaultAsync(r => r.Id == job.ReferenceId);
        if (receivable is null) return null;

        var guardian = await db.Guardians.SingleAsync(g => g.PhoneNumber == job.RecipientPhoneNumber);
        return await BuildPaymentReminderAsync(receivable, guardian.FirstName, db, clock);
    }

    // Gönderimle önizleme (SendPaymentReminder.PreviewAsync) aynı metni görsün diye tek yer.
    // Mesaj gönderim anındaki kaydın TÜM açık borcunu yazar (ReminderDues): birden fazla dönem
    // birikmişse dönemler sıralanır, tutar kalanların toplamıdır - kartın "Ödeme al" tutarıyla aynı.
    // Şablon metni Meta onaylı olduğu için değişmez; yalnızca {{period}} ve {{amount}} dolar.
    public static async Task<BuiltMessage> BuildPaymentReminderAsync(
        Receivable receivable, string guardianFirstName, AbderaDbContext db, IClock clock)
    {
        var enrollment = await db.Enrollments.SingleAsync(e => e.Id == receivable.EnrollmentId);
        var student = await db.Students.SingleAsync(s => s.Id == enrollment.StudentId);
        var dues = await Modules.Billing.Features.ReminderDues.ForAsync(receivable, db, clock);
        var periods = dues.Lines.Count > 0 ? dues.Lines.Select(line => line.Period).ToList() : [receivable.Period];
        var amount = dues.Lines.Count > 0 ? dues.Total : receivable.Amount;

        // Not: bu kültür-bağımlı biçimlendirme kasıtlı ve güvenli - kullanıcıya (veliye)
        // gösterilecek bir WhatsApp metni oluşturuyoruz, JSON değil. CLAUDE.md'nin
        // "InvariantCulture kullan" kuralı yalnızca makine-makine veriler (jsonb) içindir;
        // burada açıkça tr-TR istiyoruz ("2.000,00" - Türk okuyucunun beklediği biçim).
        var turkishCulture = new System.Globalization.CultureInfo("tr-TR");
        var parameters = new Dictionary<string, string>
        {
            ["guardian_name"] = guardianFirstName,
            ["student_name"] = $"{student.FirstName} {student.LastName}",
            ["period"] = PeriodList(periods),
            ["amount"] = amount.ToString("N2", turkishCulture),
            ["currency"] = receivable.Currency,
        };

        return new BuiltMessage("payment_reminder", parameters);
    }

    // "{period} dönemi aidatı" kalıbına oturan liste: "2026-09", "2026-09 ve 2026-10",
    // "2026-09, 2026-10 ve 3.".
    public static string PeriodList(IReadOnlyList<string> periods)
    {
        var labels = periods.Select(BillingCycle.MessageLabel).ToList();
        return labels.Count == 1 ? labels[0] : $"{string.Join(", ", labels[..^1])} ve {labels[^1]}";
    }
}
