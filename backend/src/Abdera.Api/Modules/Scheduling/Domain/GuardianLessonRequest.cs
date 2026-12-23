using Abdera.Api.Shared;

namespace Abdera.Api.Modules.Scheduling.Domain;

public enum GuardianLessonRequestKind
{
    // "Bu derse gelemeyeceğiz, iptal edilsin."
    Cancel,
    // "Telafi hakkımızı bu saatte kullanmak istiyoruz."
    Makeup,
}

public enum GuardianLessonRequestStatus
{
    Pending,
    Approved,
    Rejected,
    // Veli karar verilmeden vazgeçti.
    Withdrawn,
    // Karara gerek kalmadı: okul dersi kendisi iptal etti ya da telafiyi kendisi planladı.
    Closed,
}

// Velinin portaldan açtığı ders iptali / telafi saati talebi (docs/10-decisions.md BI). Takvim talep
// açılınca DEĞİŞMEZ; yönetici onaylayınca CancelLesson ve MakeupCredits'in kendi yollarından değişir.
//
// LessonChangeRequest'ten ayrı bir tablo: o talep personelindir (requested_by → users) ve her zaman
// yeni bir saat önerir; velinin users satırı yoktur ve iptal talebinde önerilen saat olmaz.
public class GuardianLessonRequest
{
    public const int NoteMaxLength = 300;

    public Guid Id { get; private set; }
    public Guid GuardianId { get; private set; }
    public Guid StudentId { get; private set; }
    public GuardianLessonRequestKind Kind { get; private set; }

    // Kind = Cancel
    public Guid? LessonId { get; private set; }

    // Kind = Makeup
    public Guid? MakeupCreditId { get; private set; }
    public Guid? TeacherId { get; private set; }
    public Guid? InstrumentId { get; private set; }
    public DateTimeOffset? ProposedStartAt { get; private set; }
    public DateTimeOffset? ProposedEndAt { get; private set; }

    public string? Note { get; private set; }
    public GuardianLessonRequestStatus Status { get; private set; } = GuardianLessonRequestStatus.Pending;
    public Guid? DecidedBy { get; private set; }
    public string? DecisionNote { get; private set; }
    public DateTimeOffset CreatedAt { get; private set; }
    public DateTimeOffset UpdatedAt { get; private set; }
    public DateTimeOffset? ResolvedAt { get; private set; }

    private GuardianLessonRequest() { }

    public static GuardianLessonRequest ForCancel(Guid guardianId, Lesson lesson, string? note, DateTimeOffset now)
    {
        if (lesson.Status == LessonStatus.Makeup)
            throw new ConflictException("Telafi dersi portaldan iptal edilemez. Okula mesaj yazabilirsiniz.");
        if (lesson.Status != LessonStatus.Normal)
            throw new ConflictException("Bu ders artık planlı değil. Sayfayı yenileyin.");
        if (lesson.StartAt <= now)
            throw new ConflictException("Ders başladığı için iptal istenemez. Okula mesaj yazabilirsiniz.");

        return new GuardianLessonRequest
        {
            Id = Guid.NewGuid(),
            GuardianId = guardianId,
            StudentId = lesson.StudentId,
            Kind = GuardianLessonRequestKind.Cancel,
            LessonId = lesson.Id,
            Note = Clean(note, "note"),
            CreatedAt = now,
            UpdatedAt = now,
        };
    }

    public static GuardianLessonRequest ForMakeup(
        Guid guardianId, Guid studentId, Guid makeupCreditId, Guid teacherId, Guid instrumentId,
        DateTimeOffset startAt, DateTimeOffset endAt, string? note, DateTimeOffset now)
    {
        if (endAt <= startAt) throw new ArgumentException("Bitiş zamanı başlangıçtan sonra olmalı.", nameof(endAt));

        return new GuardianLessonRequest
        {
            Id = Guid.NewGuid(),
            GuardianId = guardianId,
            StudentId = studentId,
            Kind = GuardianLessonRequestKind.Makeup,
            MakeupCreditId = makeupCreditId,
            TeacherId = teacherId,
            InstrumentId = instrumentId,
            ProposedStartAt = startAt,
            ProposedEndAt = endAt,
            Note = Clean(note, "note"),
            CreatedAt = now,
            UpdatedAt = now,
        };
    }

    public void Approve(Guid decidedBy, DateTimeOffset now) =>
        Resolve(GuardianLessonRequestStatus.Approved, decidedBy, null, now);

    public void Reject(Guid decidedBy, string? note, DateTimeOffset now) =>
        Resolve(GuardianLessonRequestStatus.Rejected, decidedBy, Clean(note, "note"), now);

    public void Withdraw(DateTimeOffset now) =>
        Resolve(GuardianLessonRequestStatus.Withdrawn, null, null, now);

    public void Close(DateTimeOffset now) =>
        Resolve(GuardianLessonRequestStatus.Closed, null, null, now);

    private void Resolve(GuardianLessonRequestStatus status, Guid? decidedBy, string? note, DateTimeOffset now)
    {
        if (Status != GuardianLessonRequestStatus.Pending)
            throw new ConflictException("Bu talep zaten sonuçlanmış. Sayfayı yenileyin.");

        Status = status;
        DecidedBy = decidedBy;
        DecisionNote = note;
        ResolvedAt = now;
        UpdatedAt = now;
    }

    private static string? Clean(string? note, string field)
    {
        if (string.IsNullOrWhiteSpace(note)) return null;
        var trimmed = note.Trim();
        if (trimmed.Length > NoteMaxLength)
            throw new ValidationFailedException(new Dictionary<string, string[]>
            {
                [field] = [$"Not en fazla {NoteMaxLength} karakter olabilir."],
            });
        return trimmed;
    }
}
