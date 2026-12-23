using Abdera.Api.Shared;

namespace Abdera.Api.Modules.People.Domain;

// docs/03-erd.md - People > student_guardians. Kompozit anahtar (studentId, guardianId) -
// bir öğrencinin birden fazla velisi, bir velinin birden fazla öğrencisi olabilir.
public class StudentGuardian
{
    public Guid StudentId { get; private set; }
    public Guid GuardianId { get; private set; }
    public string? Relationship { get; private set; }
    public bool IsPrimary { get; private set; }

    public const int RelationshipMaxLength = 50;

    private StudentGuardian() { }

    public static StudentGuardian Create(Guid studentId, Guid guardianId, string? relationship, bool isPrimary)
    {
        return new StudentGuardian
        {
            StudentId = studentId,
            GuardianId = guardianId,
            Relationship = Normalize(relationship),
            IsPrimary = isPrimary,
        };
    }

    // Boş metin yakınlığı temizler.
    public void ChangeRelationship(string? relationship) => Relationship = Normalize(relationship);

    private static string? Normalize(string? relationship)
    {
        var trimmed = relationship?.Trim();
        if (string.IsNullOrEmpty(trimmed)) return null;
        if (trimmed.Length > RelationshipMaxLength)
            throw new ValidationFailedException(new Dictionary<string, string[]>
            {
                ["relationship"] = [$"Yakınlık en fazla {RelationshipMaxLength} karakter olabilir."],
            });
        return trimmed;
    }
}
