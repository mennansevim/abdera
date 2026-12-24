using Abdera.Api.Modules.People.Domain;

namespace Abdera.Tests.Unit;

// Canlı QA turunda bulunan gerçek buglar: Student/Teacher/Guardian, DB'deki
// HasMaxLength(100) sınırını uygulama katmanında hiç kontrol etmiyordu - aşırı uzun bir ad
// yakalanmayan bir DbUpdateException (500) ile patlıyordu. Student.BirthDate hiç
// sınırlanmamıştı (gelecek/1500 gibi tarihler 201 ile kabul ediliyordu). Enrollment.StartedAt
// eksik gönderilirse sessizce default(DateOnly) (0001-01-01) oluyordu.
public class PeopleDomainTests
{
    private static readonly DateTimeOffset Now = new(2026, 9, 11, 10, 0, 0, TimeSpan.Zero);

    [Fact]
    public void Student_names_are_stored_in_title_case_on_create_and_update()
    {
        var student = Student.Create("mİRAY", "SEVİM", new DateOnly(2015, 1, 1), Now);
        Assert.Equal(("Miray", "Sevim"), (student.FirstName, student.LastName));

        student.Update("ışıl  su", "ÖZGÜR", new DateOnly(2015, 1, 1), Now);
        Assert.Equal(("Işıl Su", "Özgür"), (student.FirstName, student.LastName));
    }

    [Fact]
    public void Student_create_throws_when_first_name_exceeds_max_length()
    {
        var tooLong = new string('a', 101);

        Assert.Throws<ArgumentException>(() => Student.Create(tooLong, "Soyad", new DateOnly(2015, 1, 1), Now));
    }

    [Fact]
    public void Student_create_allows_name_at_exactly_max_length()
    {
        var atLimit = new string('a', 100);

        var student = Student.Create(atLimit, "Soyad", new DateOnly(2015, 1, 1), Now);

        Assert.Equal(100, student.FirstName.Length);
    }

    [Fact]
    public void Student_create_throws_when_birth_date_is_in_the_future()
    {
        Assert.Throws<ArgumentException>(() => Student.Create("Ad", "Soyad", new DateOnly(2099, 1, 1), Now));
    }

    [Fact]
    public void Student_create_throws_when_birth_date_is_unreasonably_old()
    {
        Assert.Throws<ArgumentException>(() => Student.Create("Ad", "Soyad", new DateOnly(1500, 1, 1), Now));
    }

    [Fact]
    public void Student_create_accepts_todays_date_as_birth_date()
    {
        var today = DateOnly.FromDateTime(Now.UtcDateTime);

        var student = Student.Create("Ad", "Soyad", today, Now);

        Assert.Equal(today, student.BirthDate);
    }

    [Fact]
    public void Student_update_throws_when_birth_date_is_in_the_future()
    {
        var student = Student.Create("Ad", "Soyad", new DateOnly(2015, 1, 1), Now);

        Assert.Throws<ArgumentException>(() => student.Update("Ad", "Soyad", new DateOnly(2099, 1, 1), Now));
    }

    [Fact]
    public void Teacher_create_throws_when_last_name_exceeds_max_length()
    {
        var tooLong = new string('a', 101);

        Assert.Throws<ArgumentException>(() => Teacher.Create("Ad", tooLong, Now));
    }

    [Fact]
    public void Guardian_create_throws_when_first_name_exceeds_max_length()
    {
        var tooLong = new string('a', 101);

        Assert.Throws<ArgumentException>(() => Guardian.Create(tooLong, "Soyad", "+905551112233", Now));
    }

    [Fact]
    public void Enrollment_create_throws_when_started_at_is_missing()
    {
        Assert.Throws<ArgumentException>(() => Enrollment.Create(Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), CourseKind.Individual, default, Now));
    }

    [Fact]
    public void Enrollment_create_accepts_a_real_started_at_date()
    {
        var enrollment = Enrollment.Create(
            Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), CourseKind.Group, new DateOnly(2026, 1, 1), Now);

        Assert.Equal(new DateOnly(2026, 1, 1), enrollment.StartedAt);
        Assert.Equal(CourseKind.Group, enrollment.CourseKind);
    }

    // AV: hiç girmedi / aktif (son 30 gün) / uzun süredir girmedi - hesabın tek yeri AccessStatusOf.
    [Fact]
    public void Guardian_access_status_follows_first_login_and_last_seen()
    {
        Assert.Equal(Abdera.Api.Modules.People.Features.Guardians.AccessStatus.NeverLoggedIn,
            Abdera.Api.Modules.People.Features.Guardians.AccessStatusOf(null, null, Now));
        // Giriş kaydı yok ama açık oturumla görülmüş: girmiştir (AV7).
        Assert.Equal(Abdera.Api.Modules.People.Features.Guardians.AccessStatus.Active,
            Abdera.Api.Modules.People.Features.Guardians.AccessStatusOf(null, Now.AddDays(-5), Now));
        Assert.Equal(Abdera.Api.Modules.People.Features.Guardians.AccessStatus.Dormant,
            Abdera.Api.Modules.People.Features.Guardians.AccessStatusOf(null, Now.AddDays(-31), Now));
        Assert.Equal(Abdera.Api.Modules.People.Features.Guardians.AccessStatus.Active,
            Abdera.Api.Modules.People.Features.Guardians.AccessStatusOf(Now.AddDays(-90), Now.AddDays(-29), Now));
        Assert.Equal(Abdera.Api.Modules.People.Features.Guardians.AccessStatus.Dormant,
            Abdera.Api.Modules.People.Features.Guardians.AccessStatusOf(Now.AddDays(-90), Now.AddDays(-31), Now));
    }

    [Fact]
    public void Recording_a_login_keeps_the_first_login_and_moves_the_last()
    {
        var guardian = Guardian.Create("Ayşe", "Kaya", "05551112233", Now.AddDays(-10));
        guardian.RecordLogin(Now.AddDays(-5));
        guardian.RecordLogin(Now);

        Assert.Equal(Now.AddDays(-5), guardian.FirstLoginAt);
        Assert.Equal(Now, guardian.LastLoginAt);
        Assert.Equal(Now, guardian.LastSeenAt);
        // Künye değişmedi - giriş izi updated_at'i oynatmaz.
        Assert.Equal(Now.AddDays(-10), guardian.UpdatedAt);
    }
}
