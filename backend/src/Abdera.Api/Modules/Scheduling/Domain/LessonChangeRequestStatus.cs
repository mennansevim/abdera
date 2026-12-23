namespace Abdera.Api.Modules.Scheduling.Domain;

// Personelin ders saati değişikliği talebi (docs/05-state-models.md). Velinin iptal/telafi isteği ayrı
// bir taleptir: GuardianLessonRequest (docs/10-decisions.md BI).
public enum LessonChangeRequestStatus
{
    Pending,
    Approved,
    Rejected,
}
