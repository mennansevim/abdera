using System.Net;
using System.Net.Http.Json;
using Abdera.Api.Modules.Auth.Features;
using Abdera.Api.Modules.People.Features;
using Abdera.Api.Modules.Progress.Domain;
using Abdera.Api.Modules.Progress.Features;
using Abdera.Api.Modules.Scheduling.Features;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Npgsql;

namespace Abdera.Tests.Integration;

// Progress modülünü yalnızca entity seviyesinde değil gerçek cookie auth + Minimal API +
// PostgreSQL zinciri üzerinden korur. Özellikle öğretmen scope'u URL'deki student/lesson id'sine
// güvenmeden sunucu tarafında doğrulanmalı; bu dosyanın negatif testleri o güvenlik sınırıdır.
public class ProgressFlowTests : IClassFixture<AbderaWebApplicationFactory>
{
    private readonly AbderaWebApplicationFactory _factory;

    public ProgressFlowTests(AbderaWebApplicationFactory factory)
    {
        _factory = factory;
    }

    [Fact]
    public async Task Assigned_teacher_creates_trimmed_note_and_admin_reads_cumulative_progress()
    {
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLessonAsync(admin, "progress-happy");
        using var teacher = await LoginTeacherAsync(seeded.TeacherEmail, seeded.TeacherTemporaryPassword);

        var createResponse = await teacher.PostAsJsonAsync(
            $"/api/lessons/{seeded.LessonId}/notes",
            new LessonNotes.CreateRequest(
                "  Do majör gamı  ",
                "  Ritim daha dengeli.  ",
                "  Metronomla 15 dakika  ",
                "  80 BPM'e çıkmak  ",
                "  Bach · Minuet in G  ",
                4));

        Assert.Equal(HttpStatusCode.Created, createResponse.StatusCode);
        var created = (await createResponse.Content.ReadFromJsonAsync<LessonNotes.LessonNoteResponse>(TestJson.Options))!;
        Assert.Equal(seeded.LessonId, created.LessonId);
        Assert.Equal(seeded.TeacherId, created.TeacherId);
        Assert.Equal("Do majör gamı", created.Practiced);
        Assert.Equal("Ritim daha dengeli.", created.Note);
        Assert.Equal("Metronomla 15 dakika", created.Homework);
        Assert.Equal("80 BPM'e çıkmak", created.NextGoal);
        Assert.Equal("Bach · Minuet in G", created.PieceTitle);
        Assert.Equal(4, created.PieceDifficulty);
        Assert.Equal($"/api/lessons/{seeded.LessonId}/notes/{created.Id}", createResponse.Headers.Location?.ToString());

        var parentCommentResponse = await teacher.PutAsJsonAsync(
            $"/api/lesson-notes/{created.Id}/parent-comment",
            new LessonNotes.ParentCommentRequest("Ritmi belirgin biçimde dengelendi; düzenli çalışmayla tempo hedefini yakalıyor.", true));
        Assert.Equal(HttpStatusCode.OK, parentCommentResponse.StatusCode);
        var approvedComment = (await parentCommentResponse.Content.ReadFromJsonAsync<LessonNotes.LessonNoteResponse>(TestJson.Options))!;
        Assert.NotNull(approvedComment.ParentCommentApprovedAt);
        Assert.Equal(seeded.TeacherId, approvedComment.ParentCommentApprovedBy);

        await using (var auditDb = await _factory.CreateDbContextAsync())
        {
            Assert.True(await auditDb.AuditLogs.AnyAsync(item => item.Action == "lesson_note.created" && item.EntityId == created.Id));
            Assert.True(await auditDb.AuditLogs.AnyAsync(item => item.Action == "lesson_note.parent_comment_approved" && item.EntityId == created.Id));
        }

        var teacherListResponse = await teacher.GetAsync($"/api/lessons/{seeded.LessonId}/notes");
        Assert.Equal(HttpStatusCode.OK, teacherListResponse.StatusCode);
        var notes = await teacherListResponse.Content.ReadFromJsonAsync<List<LessonNotes.LessonNoteResponse>>(TestJson.Options);
        Assert.Contains(notes!, note => note.Id == created.Id);

        var progressResponse = await admin.GetAsync($"/api/students/{seeded.StudentId}/progress");
        Assert.Equal(HttpStatusCode.OK, progressResponse.StatusCode);
        var progress = (await progressResponse.Content.ReadFromJsonAsync<StudentProgress.ProgressResponse>(TestJson.Options))!;
        Assert.Equal(seeded.StudentId, progress.StudentId);
        Assert.Equal("Öğrenciprogress-Happy Soyad", progress.StudentName); // ad kelime başlarıyla saklanır
        Assert.Equal(1, progress.EntryCount);
        // Create yanıtındaki DateTimeOffset 100ns hassasiyetinde olabilir; PostgreSQL
        // timestamptz ise mikrosaniyeye yuvarlar. Aynı anı temsil eden değerleri
        // veritabanının gerçek hassasiyetinde karşılaştır.
        Assert.NotNull(progress.LastEntryAt);
        Assert.InRange(
            (created.CreatedAt - progress.LastEntryAt.Value).Duration(),
            TimeSpan.Zero,
            TimeSpan.FromMicroseconds(1));

        var entry = Assert.Single(progress.Entries);
        Assert.Equal(created.Id, entry.Id);
        Assert.Equal(seeded.LessonId, entry.LessonId);
        Assert.Equal(seeded.TeacherId, entry.TeacherId);
        Assert.Equal("Öğretmenprogress-happy Soyad", entry.TeacherName);
        Assert.Equal(seeded.InstrumentName, entry.InstrumentName);
        Assert.Equal("Bach · Minuet in G", entry.PieceTitle);
        Assert.Equal(4, entry.PieceDifficulty);
        Assert.Equal(approvedComment.ParentComment, entry.ParentComment);
    }

    [Theory]
    [InlineData(0)]
    [InlineData(6)]
    public async Task Piece_difficulty_outside_one_to_five_is_rejected_without_persisting(int difficulty)
    {
        await using var db = await _factory.CreateDbContextAsync();
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLessonAsync(admin, $"progress-invalid-{difficulty}");
        using var teacher = await LoginTeacherAsync(seeded.TeacherEmail, seeded.TeacherTemporaryPassword);

        var response = await teacher.PostAsJsonAsync(
            $"/api/lessons/{seeded.LessonId}/notes",
            new LessonNotes.CreateRequest(null, "Not", null, null, "Eser", difficulty));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        var problemBody = await response.Content.ReadAsStringAsync();
        Assert.Contains("1 ile 5", problemBody);
        Assert.False(await db.LessonNotes.AnyAsync(note => note.LessonId == seeded.LessonId));
    }

    [Fact]
    public async Task Admin_has_read_only_progress_access_and_cannot_create_lesson_note()
    {
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLessonAsync(admin, "progress-admin-readonly");

        var createResponse = await admin.PostAsJsonAsync(
            $"/api/lessons/{seeded.LessonId}/notes",
            new LessonNotes.CreateRequest(null, "Admin notu", null, null));

        Assert.Equal(HttpStatusCode.Forbidden, createResponse.StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await admin.GetAsync($"/api/lessons/{seeded.LessonId}/notes")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await admin.GetAsync($"/api/students/{seeded.StudentId}/progress")).StatusCode);
    }

    [Fact]
    public async Task Unassigned_teacher_cannot_read_or_write_another_teachers_progress_data()
    {
        var admin = await CreateAdminClientAsync();
        var owner = await SeedLessonAsync(admin, "progress-owner");
        var unrelated = await SeedLessonAsync(admin, "progress-unrelated");
        using var unrelatedTeacher = await LoginTeacherAsync(
            unrelated.TeacherEmail,
            unrelated.TeacherTemporaryPassword);

        var createResponse = await unrelatedTeacher.PostAsJsonAsync(
            $"/api/lessons/{owner.LessonId}/notes",
            new LessonNotes.CreateRequest(null, "Yetkisiz", null, null));
        var listResponse = await unrelatedTeacher.GetAsync($"/api/lessons/{owner.LessonId}/notes");
        var progressResponse = await unrelatedTeacher.GetAsync($"/api/students/{owner.StudentId}/progress");

        Assert.Equal(HttpStatusCode.Forbidden, createResponse.StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, listResponse.StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, progressResponse.StatusCode);
    }

    [Fact]
    public async Task Teacher_deletes_own_note_and_it_disappears_from_lesson_and_progress_with_audit()
    {
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLessonAsync(admin, "progress-delete");
        using var teacher = await LoginTeacherAsync(seeded.TeacherEmail, seeded.TeacherTemporaryPassword);
        var kept = await CreateNoteAsync(teacher, seeded.LessonId, "Kalacak not");
        var wrong = await CreateNoteAsync(teacher, seeded.LessonId, "Yanlış öğrenciye yazıldı");

        Assert.Equal(HttpStatusCode.NoContent, (await teacher.DeleteAsync($"/api/lesson-notes/{wrong.Id}")).StatusCode);

        var notes = await teacher.GetFromJsonAsync<List<LessonNotes.LessonNoteResponse>>(
            $"/api/lessons/{seeded.LessonId}/notes", TestJson.Options);
        Assert.Equal(kept.Id, Assert.Single(notes!).Id);
        Assert.Equal(HttpStatusCode.NotFound, (await teacher.DeleteAsync($"/api/lesson-notes/{wrong.Id}")).StatusCode);

        await using var db = await _factory.CreateDbContextAsync();
        var audit = await db.AuditLogs.SingleAsync(log => log.EntityId == wrong.Id && log.Action == "lesson_note.deleted");
        Assert.DoesNotContain("Yanlış öğrenciye", audit.BeforeJson!);
    }

    [Fact]
    public async Task Admin_and_other_teacher_cannot_delete_a_lesson_note()
    {
        var admin = await CreateAdminClientAsync();
        var owner = await SeedLessonAsync(admin, "progress-delete-owner");
        var unrelated = await SeedLessonAsync(admin, "progress-delete-stranger");
        using var ownerTeacher = await LoginTeacherAsync(owner.TeacherEmail, owner.TeacherTemporaryPassword);
        using var strangerTeacher = await LoginTeacherAsync(unrelated.TeacherEmail, unrelated.TeacherTemporaryPassword);
        var note = await CreateNoteAsync(ownerTeacher, owner.LessonId, "Sahibinin notu");

        Assert.Equal(HttpStatusCode.Forbidden, (await admin.DeleteAsync($"/api/lesson-notes/{note.Id}")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await strangerTeacher.DeleteAsync($"/api/lesson-notes/{note.Id}")).StatusCode);

        await using var db = await _factory.CreateDbContextAsync();
        Assert.True(await db.LessonNotes.AnyAsync(item => item.Id == note.Id));
    }

    // Silinen notu özetleyen yorum gösterilmemeli: dönemin yorumu düşer, kalan notlardan
    // yeniden üretilir.
    [Fact]
    public async Task Deleting_a_note_regenerates_its_period_summary_from_the_remaining_notes()
    {
        var generator = new FakeSummaryGenerator();
        using var factory = WithSummaryGenerator(generator);
        var admin = await CreateAdminClientAsync(factory);
        var seeded = await SeedLessonAsync(admin, "summary-regen");
        using var teacher = await LoginTeacherAsync(seeded.TeacherEmail, seeded.TeacherTemporaryPassword, factory);
        await MoveLessonAsync(seeded.LessonId, daysAgo: 40);
        await CreateNotesAsync(teacher, seeded.LessonId, 2, "Ders notu");
        var extra = await CreateNoteAsync(teacher, seeded.LessonId, "Silinecek not.");
        Assert.Equal("Yorum #1", Assert.Single((await GetSummariesAsync(teacher, seeded.StudentId)).Periods).Summary);

        (await teacher.DeleteAsync($"/api/lesson-notes/{extra.Id}")).EnsureSuccessStatusCode();
        var after = Assert.Single((await GetSummariesAsync(teacher, seeded.StudentId)).Periods);

        Assert.Equal("Yorum #2", after.Summary);
        Assert.Equal(2, after.NoteCount);
        Assert.DoesNotContain(generator.Requests[1].Notes, item => item.Note == "Silinecek not.");
    }

    // "Ders devam ediyor" kısayolu: eser en son eser yazılmış nottan, ödev en son nottan gelir;
    // ilk dersin öncesi yoktur; başka öğretmen öneriyi de okuyamaz.
    [Fact]
    public async Task Previous_note_carries_the_latest_notes_practice_homework_and_piece_for_the_continue_shortcut()
    {
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLessonAsync(admin, "progress-previous");
        var unrelated = await SeedLessonAsync(admin, "progress-previous-other");
        using var teacher = await LoginTeacherAsync(seeded.TeacherEmail, seeded.TeacherTemporaryPassword);
        using var unrelatedTeacher = await LoginTeacherAsync(unrelated.TeacherEmail, unrelated.TeacherTemporaryPassword);

        var lessons = (await teacher.GetFromJsonAsync<List<Calendar.LessonResponse>>(
                $"/api/calendar?from={Uri.EscapeDataString(DateTimeOffset.UtcNow.AddDays(-1).ToString("O"))}" +
                $"&to={Uri.EscapeDataString(DateTimeOffset.UtcNow.AddDays(90).ToString("O"))}",
                TestJson.Options))!
            .Where(lesson => lesson.StudentId == seeded.StudentId)
            .OrderBy(lesson => lesson.StartAt)
            .Take(3)
            .ToList();
        Assert.Equal(3, lessons.Count);

        Assert.Equal(HttpStatusCode.Created, (await teacher.PostAsJsonAsync($"/api/lessons/{lessons[0].Id}/notes",
            new LessonNotes.CreateRequest("Gam", null, "Gam her gün", "Tempo",
                PieceTitle: "Für Elise", PieceDifficulty: 3, PieceComposer: "Beethoven", PieceStatus: RepertoireStatus.Learning))).StatusCode);
        Assert.Equal(HttpStatusCode.Created, (await teacher.PostAsJsonAsync($"/api/lessons/{lessons[1].Id}/notes",
            new LessonNotes.CreateRequest("Ritim", "Odaklıydı", "Etüt 3", null))).StatusCode);

        var first = await teacher.GetFromJsonAsync<LessonNotes.PreviousResponse>(
            $"/api/lessons/{lessons[0].Id}/notes/previous", TestJson.Options);
        Assert.Null(first!.Previous);

        var second = (await teacher.GetFromJsonAsync<LessonNotes.PreviousResponse>(
            $"/api/lessons/{lessons[1].Id}/notes/previous", TestJson.Options))!.Previous!;
        Assert.Equal("Für Elise", second.PieceTitle);
        Assert.Equal("Beethoven", second.PieceComposer);
        Assert.Equal(3, second.PieceDifficulty);
        Assert.Equal(RepertoireStatus.Learning, second.PieceStatus);

        // Son notta eser yok: daha eski bir nottaki eser "devam" önerisi olarak geri gelmez.
        var third = (await teacher.GetFromJsonAsync<LessonNotes.PreviousResponse>(
            $"/api/lessons/{lessons[2].Id}/notes/previous", TestJson.Options))!.Previous!;
        Assert.Equal(lessons[1].StartAt, third.LessonStartAt);
        Assert.Equal("Ritim", third.Practiced);
        Assert.Equal("Etüt 3", third.Homework);
        Assert.Null(third.NextGoal);
        Assert.Null(third.PieceTitle);
        Assert.Null(third.PieceComposer);

        Assert.Equal(HttpStatusCode.Forbidden,
            (await unrelatedTeacher.GetAsync($"/api/lessons/{lessons[2].Id}/notes/previous")).StatusCode);
    }

    [Fact]
    public async Task Progress_timeline_is_newest_first_and_empty_student_has_null_last_entry()
    {
        await using var db = await _factory.CreateDbContextAsync();
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLessonAsync(admin, "progress-order");

        var emptyResponse = await admin.GetAsync($"/api/students/{seeded.StudentId}/progress");
        var empty = (await emptyResponse.Content.ReadFromJsonAsync<StudentProgress.ProgressResponse>(TestJson.Options))!;
        Assert.Equal(0, empty.EntryCount);
        Assert.Null(empty.LastEntryAt);
        Assert.Empty(empty.Entries);

        var olderAt = new DateTimeOffset(2026, 8, 20, 10, 0, 0, TimeSpan.Zero);
        var newerAt = olderAt.AddDays(1);
        var older = LessonNote.Create(
            seeded.LessonId, seeded.TeacherId, null, "Eski not", null, null, null, null, olderAt);
        var newer = LessonNote.Create(
            seeded.LessonId, seeded.TeacherId, null, "Yeni not", null, null, null, null, newerAt);
        db.LessonNotes.AddRange(older, newer);
        await db.SaveChangesAsync();

        var response = await admin.GetAsync($"/api/students/{seeded.StudentId}/progress");
        var progress = (await response.Content.ReadFromJsonAsync<StudentProgress.ProgressResponse>(TestJson.Options))!;

        Assert.Equal(2, progress.EntryCount);
        Assert.Equal(newerAt, progress.LastEntryAt);
        Assert.Equal([newer.Id, older.Id], progress.Entries.Select(entry => entry.Id).ToArray());
    }

    [Fact]
    public async Task Missing_lesson_and_student_return_not_found_instead_of_empty_success()
    {
        var admin = await CreateAdminClientAsync();

        Assert.Equal(
            HttpStatusCode.NotFound,
            (await admin.GetAsync($"/api/lessons/{Guid.NewGuid()}/notes")).StatusCode);
        Assert.Equal(
            HttpStatusCode.NotFound,
            (await admin.GetAsync($"/api/students/{Guid.NewGuid()}/progress")).StatusCode);
    }

    [Fact]
    public async Task Skill_definitions_are_seeded_and_instrument_filter_includes_common_plus_matching_skills()
    {
        var admin = await CreateAdminClientAsync();
        var instruments = await admin.GetFromJsonAsync<List<Instruments.InstrumentResponse>>(
            "/api/instruments", TestJson.Options);
        var piano = instruments!.Single(item => item.Code == "PIANO");

        var all = await admin.GetFromJsonAsync<List<SkillAssessments.SkillDefinitionResponse>>(
            "/api/skill-definitions", TestJson.Options);
        var pianoSkills = await admin.GetFromJsonAsync<List<SkillAssessments.SkillDefinitionResponse>>(
            $"/api/skill-definitions?instrumentId={piano.Id}", TestJson.Options);

        Assert.Contains(all!, skill => skill.Code == "RHYTHM" && skill.InstrumentId is null);
        Assert.Contains(all!, skill => skill.Code == "CHORD_TRANSITION" && skill.InstrumentId is not null);
        Assert.Contains(pianoSkills!, skill => skill.Code == "RHYTHM" && skill.InstrumentId is null);
        Assert.Contains(pianoSkills!, skill => skill.Code == "HAND_COORDINATION" && skill.InstrumentId == piano.Id);
        Assert.DoesNotContain(pianoSkills!, skill => skill.Code == "CHORD_TRANSITION");
    }

    [Fact]
    public async Task Progress_database_constraints_reject_duplicate_skill_code_and_out_of_range_score()
    {
        await using var duplicateContext = await _factory.CreateDbContextAsync();
        duplicateContext.SkillDefinitions.Add(SkillDefinition.Create("rhythm", "Tekrar Ritim"));
        await Assert.ThrowsAsync<DbUpdateException>(() => duplicateContext.SaveChangesAsync());

        await using var db = await _factory.CreateDbContextAsync();
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLessonAsync(admin, "progress-db-constraint");
        var skillId = await db.SkillDefinitions
            .Where(skill => skill.Code == "RHYTHM")
            .Select(skill => skill.Id)
            .SingleAsync();

        var exception = await Assert.ThrowsAsync<PostgresException>(() => db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO skill_assessments
                (id, student_id, skill_definition_id, teacher_id, lesson_id, score, note, assessed_at)
            VALUES
                ({Guid.NewGuid()}, {seeded.StudentId}, {skillId}, {seeded.TeacherId}, {seeded.LessonId}, {6}, {"geçersiz"}, {DateTimeOffset.UtcNow})
            """));

        Assert.Equal(PostgresErrorCodes.CheckViolation, exception.SqlState);
        Assert.Equal("ck_skill_assessments_score", exception.ConstraintName);
    }

    [Fact]
    public async Task Assigned_teacher_records_lesson_skill_assessment_and_history_is_newest_first()
    {
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLessonAsync(admin, "skill-happy");
        var definitions = await admin.GetFromJsonAsync<List<SkillAssessments.SkillDefinitionResponse>>(
            "/api/skill-definitions", TestJson.Options);
        Assert.NotNull(definitions);
        var rhythm = definitions.Single(skill => skill.Code == "RHYTHM");
        using var teacher = await LoginTeacherAsync(seeded.TeacherEmail, seeded.TeacherTemporaryPassword);

        var firstResponse = await teacher.PostAsJsonAsync(
            $"/api/students/{seeded.StudentId}/skill-assessments",
            new SkillAssessments.CreateRequest(rhythm.Id, seeded.LessonId, 3, "  Temel ritim oturuyor  "));
        await Task.Delay(10);
        var secondResponse = await teacher.PostAsJsonAsync(
            $"/api/students/{seeded.StudentId}/skill-assessments",
            new SkillAssessments.CreateRequest(rhythm.Id, seeded.LessonId, 4, "Daha dengeli"));

        Assert.Equal(HttpStatusCode.Created, firstResponse.StatusCode);
        Assert.Equal(HttpStatusCode.Created, secondResponse.StatusCode);
        var first = (await firstResponse.Content.ReadFromJsonAsync<SkillAssessments.AssessmentResponse>(TestJson.Options))!;
        var second = (await secondResponse.Content.ReadFromJsonAsync<SkillAssessments.AssessmentResponse>(TestJson.Options))!;
        Assert.Equal(seeded.TeacherId, first.TeacherId);
        Assert.Equal(seeded.LessonId, first.LessonId);
        Assert.Equal("RHYTHM", first.SkillCode);
        Assert.Equal("Temel ritim oturuyor", first.Note);

        var historyResponse = await admin.GetAsync($"/api/students/{seeded.StudentId}/skill-assessments");
        Assert.Equal(HttpStatusCode.OK, historyResponse.StatusCode);
        var history = await historyResponse.Content.ReadFromJsonAsync<List<SkillAssessments.AssessmentResponse>>(TestJson.Options);
        Assert.Equal(2, history!.Count);
        Assert.Equal(second.Id, history[0].Id);
        Assert.Equal(first.Id, history[1].Id);

        var progress = await admin.GetFromJsonAsync<StudentProgress.ProgressResponse>(
            $"/api/students/{seeded.StudentId}/progress", TestJson.Options);
        Assert.Equal([second.Id, first.Id], progress!.SkillAssessments.Select(item => item.Id).ToArray());
    }

    [Fact]
    public async Task Skill_assessment_enforces_score_role_student_scope_and_instrument_compatibility()
    {
        var admin = await CreateAdminClientAsync();
        var owner = await SeedLessonAsync(admin, "skill-owner");
        var unrelated = await SeedLessonAsync(admin, "skill-unrelated");
        var definitions = await admin.GetFromJsonAsync<List<SkillAssessments.SkillDefinitionResponse>>(
            "/api/skill-definitions", TestJson.Options);
        Assert.NotNull(definitions);
        var rhythm = definitions.Single(skill => skill.Code == "RHYTHM");
        var guitarSkill = definitions.Single(skill => skill.Code == "CHORD_TRANSITION");
        using var ownerTeacher = await LoginTeacherAsync(owner.TeacherEmail, owner.TeacherTemporaryPassword);
        using var unrelatedTeacher = await LoginTeacherAsync(unrelated.TeacherEmail, unrelated.TeacherTemporaryPassword);

        var invalidScore = await ownerTeacher.PostAsJsonAsync(
            $"/api/students/{owner.StudentId}/skill-assessments",
            new SkillAssessments.CreateRequest(rhythm.Id, owner.LessonId, 6, null));
        var wrongInstrument = await ownerTeacher.PostAsJsonAsync(
            $"/api/students/{owner.StudentId}/skill-assessments",
            new SkillAssessments.CreateRequest(guitarSkill.Id, owner.LessonId, 3, null));
        var unrelatedStudent = await unrelatedTeacher.PostAsJsonAsync(
            $"/api/students/{owner.StudentId}/skill-assessments",
            new SkillAssessments.CreateRequest(rhythm.Id, owner.LessonId, 3, null));
        var adminWrite = await admin.PostAsJsonAsync(
            $"/api/students/{owner.StudentId}/skill-assessments",
            new SkillAssessments.CreateRequest(rhythm.Id, owner.LessonId, 3, null));

        Assert.Equal(HttpStatusCode.BadRequest, invalidScore.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, wrongInstrument.StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, unrelatedStudent.StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, adminWrite.StatusCode);
    }

    [Fact]
    public async Task Teacher_creates_lists_and_completes_practice_assignment_while_admin_remains_read_only()
    {
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLessonAsync(admin, "practice-happy");
        using var teacher = await LoginTeacherAsync(seeded.TeacherEmail, seeded.TeacherTemporaryPassword);
        var dueDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(7));

        var createResponse = await teacher.PostAsJsonAsync(
            $"/api/lessons/{seeded.LessonId}/practice-assignments",
            new PracticeAssignments.CreateRequest("  Her gün 15 dakika metronom  ", dueDate));

        Assert.Equal(HttpStatusCode.Created, createResponse.StatusCode);
        var created = (await createResponse.Content.ReadFromJsonAsync<PracticeAssignments.AssignmentResponse>(TestJson.Options))!;
        Assert.Equal("Her gün 15 dakika metronom", created.Description);
        Assert.Equal(dueDate, created.DueDate);
        Assert.False(created.Completed);

        var adminList = await admin.GetFromJsonAsync<List<PracticeAssignments.AssignmentResponse>>(
            $"/api/lessons/{seeded.LessonId}/practice-assignments", TestJson.Options);
        Assert.Contains(adminList!, item => item.Id == created.Id);

        var adminCreate = await admin.PostAsJsonAsync(
            $"/api/lessons/{seeded.LessonId}/practice-assignments",
            new PracticeAssignments.CreateRequest("Admin ödevi", null));
        Assert.Equal(HttpStatusCode.Forbidden, adminCreate.StatusCode);

        var complete = await teacher.PatchAsync($"/api/practice-assignments/{created.Id}/complete", null);
        Assert.Equal(HttpStatusCode.OK, complete.StatusCode);
        var completed = (await complete.Content.ReadFromJsonAsync<PracticeAssignments.AssignmentResponse>(TestJson.Options))!;
        Assert.True(completed.Completed);

        var duplicateComplete = await teacher.PatchAsync($"/api/practice-assignments/{created.Id}/complete", null);
        Assert.Equal(HttpStatusCode.Conflict, duplicateComplete.StatusCode);
    }

    [Fact]
    public async Task Unassigned_teacher_cannot_read_create_or_complete_practice_assignment()
    {
        var admin = await CreateAdminClientAsync();
        var owner = await SeedLessonAsync(admin, "practice-owner");
        var unrelated = await SeedLessonAsync(admin, "practice-unrelated");
        using var ownerTeacher = await LoginTeacherAsync(owner.TeacherEmail, owner.TeacherTemporaryPassword);
        using var unrelatedTeacher = await LoginTeacherAsync(unrelated.TeacherEmail, unrelated.TeacherTemporaryPassword);
        var createdResponse = await ownerTeacher.PostAsJsonAsync(
            $"/api/lessons/{owner.LessonId}/practice-assignments",
            new PracticeAssignments.CreateRequest("Gam", null));
        var created = (await createdResponse.Content.ReadFromJsonAsync<PracticeAssignments.AssignmentResponse>(TestJson.Options))!;

        Assert.Equal(
            HttpStatusCode.Forbidden,
            (await unrelatedTeacher.GetAsync($"/api/lessons/{owner.LessonId}/practice-assignments")).StatusCode);
        Assert.Equal(
            HttpStatusCode.Forbidden,
            (await unrelatedTeacher.PostAsJsonAsync(
                $"/api/lessons/{owner.LessonId}/practice-assignments",
                new PracticeAssignments.CreateRequest("Yetkisiz", null))).StatusCode);
        Assert.Equal(
            HttpStatusCode.Forbidden,
            (await unrelatedTeacher.PatchAsync($"/api/practice-assignments/{created.Id}/complete", null)).StatusCode);
    }

    // --- 4 haftalık yapay zekâ yorumları (AS) ---
    // Test ortamında Ai:Provider ayarlanmadığı için DisabledProgressSummaryGenerator aktif;
    // üretim yolunu sınayan testler sahte bir üreteci WithWebHostBuilder ile enjekte eder.
    // Dönem dersin gününe göre belirlenir; testler dersleri MoveLessonAsync ile geçmişe taşır.

    [Fact]
    public async Task Running_period_waits_and_ended_period_reports_unavailable_provider_without_failing()
    {
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLessonAsync(admin, "summary-disabled");
        using var teacher = await LoginTeacherAsync(seeded.TeacherEmail, seeded.TeacherTemporaryPassword);

        var empty = await GetSummariesAsync(teacher, seeded.StudentId);
        Assert.Empty(empty.Periods);
        Assert.False(empty.AiAvailable);

        await CreateNoteAsync(teacher, seeded.LessonId, "Sol el zayıf, tempo dalgalı.");
        await MoveLessonAsync(seeded.LessonId, daysAgo: 0);
        var running = Assert.Single((await GetSummariesAsync(teacher, seeded.StudentId)).Periods);
        Assert.Equal(StudentProgressSummary.PeriodStatus.Waiting, running.Status);
        Assert.True(running.IsCurrent);
        Assert.Equal(1, running.NoteCount);

        await MoveLessonAsync(seeded.LessonId, daysAgo: 40);
        var ended = Assert.Single((await GetSummariesAsync(teacher, seeded.StudentId)).Periods);
        Assert.Equal(StudentProgressSummary.PeriodStatus.Unavailable, ended.Status);
        Assert.False(ended.IsCurrent);
        Assert.Null(ended.Summary);
        Assert.Equal(ended.Start.AddDays(27), ended.End);
    }

    [Fact]
    public async Task Each_ended_period_keeps_its_own_summary_and_a_late_note_refreshes_only_that_period()
    {
        var generator = new FakeSummaryGenerator();
        using var factory = WithSummaryGenerator(generator);
        var admin = await CreateAdminClientAsync(factory);
        var seeded = await SeedLessonAsync(admin, "summary-periods");
        using var teacher = await LoginTeacherAsync(seeded.TeacherEmail, seeded.TeacherTemporaryPassword, factory);
        var lessonIds = await GetLessonIdsAsync(admin, seeded.TeacherId);
        await MoveLessonAsync(lessonIds[0], daysAgo: 70);
        await MoveLessonAsync(lessonIds[1], daysAgo: 35);
        await CreateNoteAsync(teacher, lessonIds[0], "İlk ders: ritim dağınık.");
        await CreateNoteAsync(teacher, lessonIds[1], "Ritim oturuyor.", rating: 4);

        var first = await GetSummariesAsync(teacher, seeded.StudentId);
        var second = await GetSummariesAsync(teacher, seeded.StudentId);

        Assert.Equal(2, first.Periods.Count);
        Assert.True(first.Periods[0].Start > first.Periods[1].Start);
        Assert.All(first.Periods, period => Assert.Equal(StudentProgressSummary.PeriodStatus.Ready, period.Status));
        Assert.Equal(first.Periods.Select(period => period.Summary), second.Periods.Select(period => period.Summary));
        Assert.Equal(2, generator.Requests.Count);
        // En yeni dönem önce üretilir ve modele dönem sınırı ile ders derecesi gider.
        Assert.Equal(first.Periods[0].Start, generator.Requests[0].PeriodStart);
        Assert.Equal(first.Periods[0].End, generator.Requests[0].PeriodEnd);
        Assert.Equal(4, Assert.Single(generator.Requests[0].Notes).Rating);
        Assert.Equal("Öğrencisummary-Periods", generator.Requests[0].StudentFirstName);

        // Eski döneme sonradan yazılan not yalnızca o dönemin yorumunu bir kez yeniler.
        await CreateNoteAsync(teacher, lessonIds[0], "Geç girilen not.");
        var refreshed = await GetSummariesAsync(teacher, seeded.StudentId);
        Assert.Equal(3, generator.Requests.Count);
        Assert.Equal(2, generator.Requests[2].Notes.Count);
        Assert.Equal(first.Periods[0].Summary, refreshed.Periods[0].Summary);
        Assert.Equal("Yorum #3", refreshed.Periods[1].Summary);
        Assert.Equal(2, refreshed.Periods[1].NoteCount);

        await using var db = await _factory.CreateDbContextAsync();
        var rows = await db.ProgressSummaries.Where(summary => summary.StudentId == seeded.StudentId).ToListAsync();
        Assert.Equal(2, rows.Count);
        Assert.All(rows, row => Assert.Equal(seeded.TeacherId, row.TeacherId));
        Assert.All(rows, row => Assert.Equal("fake-model", row.Model));
    }

    [Fact]
    public async Task Generation_is_capped_per_request_so_old_students_fill_in_over_several_opens()
    {
        var generator = new FakeSummaryGenerator();
        using var factory = WithSummaryGenerator(generator);
        var admin = await CreateAdminClientAsync(factory);
        var seeded = await SeedLessonAsync(admin, "summary-cap");
        using var teacher = await LoginTeacherAsync(seeded.TeacherEmail, seeded.TeacherTemporaryPassword, factory);
        var lessonIds = await GetLessonIdsAsync(admin, seeded.TeacherId);
        for (var index = 0; index < 3; index++)
        {
            await MoveLessonAsync(lessonIds[index], daysAgo: 35 + 28 * index);
            await CreateNoteAsync(teacher, lessonIds[index], $"Not {index}.");
        }

        var firstOpen = await GetSummariesAsync(teacher, seeded.StudentId);
        Assert.Equal(StudentProgressSummary.MaxGenerationsPerRequest, generator.Requests.Count);
        Assert.Equal(StudentProgressSummary.PeriodStatus.Queued, firstOpen.Periods[^1].Status);

        var secondOpen = await GetSummariesAsync(teacher, seeded.StudentId);
        Assert.All(secondOpen.Periods, period => Assert.Equal(StudentProgressSummary.PeriodStatus.Ready, period.Status));
        Assert.Equal(3, generator.Requests.Count);
    }

    [Fact]
    public async Task Admin_and_teacher_summaries_are_cached_separately()
    {
        // Öğretmen yalnızca kendi notlarını görür; yöneticinin tüm notlardan üretilen yorumu
        // öğretmene dönmemeli (başka öğretmenin notlarını dolaylı sızdırırdı).
        var generator = new FakeSummaryGenerator();
        using var factory = WithSummaryGenerator(generator);
        var admin = await CreateAdminClientAsync(factory);
        var seeded = await SeedLessonAsync(admin, "summary-scope");
        using var teacher = await LoginTeacherAsync(seeded.TeacherEmail, seeded.TeacherTemporaryPassword, factory);
        await MoveLessonAsync(seeded.LessonId, daysAgo: 40);
        await CreateNotesAsync(teacher, seeded.LessonId, 2, "Ders notu");

        await GetSummariesAsync(admin, seeded.StudentId);
        await GetSummariesAsync(teacher, seeded.StudentId);

        Assert.Equal(2, generator.Requests.Count);
        await using var db = await _factory.CreateDbContextAsync();
        var scopes = await db.ProgressSummaries.Where(summary => summary.StudentId == seeded.StudentId)
            .Select(summary => summary.TeacherId).ToListAsync();
        Assert.Contains(null, scopes);
        Assert.Contains(seeded.TeacherId, scopes);
    }

    [Fact]
    public async Task Provider_failure_keeps_the_previous_summary_marked_as_stale()
    {
        var generator = new FakeSummaryGenerator();
        using var factory = WithSummaryGenerator(generator);
        var admin = await CreateAdminClientAsync(factory);
        var seeded = await SeedLessonAsync(admin, "summary-failure");
        using var teacher = await LoginTeacherAsync(seeded.TeacherEmail, seeded.TeacherTemporaryPassword, factory);
        await MoveLessonAsync(seeded.LessonId, daysAgo: 40);
        await CreateNotesAsync(teacher, seeded.LessonId, 2, "Not");
        await GetSummariesAsync(teacher, seeded.StudentId);

        generator.Fail = true;
        await CreateNoteAsync(teacher, seeded.LessonId, "Üçüncü not.");
        var afterFailure = Assert.Single((await GetSummariesAsync(teacher, seeded.StudentId)).Periods);

        Assert.Equal(StudentProgressSummary.PeriodStatus.Ready, afterFailure.Status);
        Assert.Equal("Yorum #1", afterFailure.Summary);
        Assert.True(afterFailure.IsStale);
    }

    [Fact]
    public async Task Deleting_a_note_drops_only_the_summary_of_its_period()
    {
        var generator = new FakeSummaryGenerator();
        using var factory = WithSummaryGenerator(generator);
        var admin = await CreateAdminClientAsync(factory);
        var seeded = await SeedLessonAsync(admin, "summary-delete");
        using var teacher = await LoginTeacherAsync(seeded.TeacherEmail, seeded.TeacherTemporaryPassword, factory);
        var lessonIds = await GetLessonIdsAsync(admin, seeded.TeacherId);
        await MoveLessonAsync(lessonIds[0], daysAgo: 70);
        await MoveLessonAsync(lessonIds[1], daysAgo: 35);
        var oldNote = await CreateNoteAsync(teacher, lessonIds[0], "Eski dönem.");
        await CreateNoteAsync(teacher, lessonIds[0], "Eski dönem, ikinci not.");
        await CreateNoteAsync(teacher, lessonIds[1], "Yeni dönem.");
        var before = await GetSummariesAsync(teacher, seeded.StudentId);

        Assert.Equal(HttpStatusCode.NoContent, (await teacher.DeleteAsync($"/api/lesson-notes/{oldNote.Id}")).StatusCode);

        await using var db = await _factory.CreateDbContextAsync();
        var remaining = Assert.Single(await db.ProgressSummaries.Where(summary => summary.StudentId == seeded.StudentId).ToListAsync());
        Assert.Equal(before.Periods[0].Start, remaining.PeriodStart);
    }

    [Fact]
    public async Task Progress_summaries_are_refused_for_an_unassigned_teacher()
    {
        var admin = await CreateAdminClientAsync();
        var owner = await SeedLessonAsync(admin, "summary-owner");
        var unrelated = await SeedLessonAsync(admin, "summary-stranger");
        using var strangerTeacher = await LoginTeacherAsync(unrelated.TeacherEmail, unrelated.TeacherTemporaryPassword);

        Assert.Equal(HttpStatusCode.Forbidden, (await strangerTeacher.GetAsync($"/api/students/{owner.StudentId}/progress-summaries")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await strangerTeacher.GetAsync($"/api/students/{owner.StudentId}/growth")).StatusCode);
    }

    // --- Gelişim çizgisi (AS) ---

    [Fact]
    public async Task Growth_line_moves_with_lesson_ratings_and_ignores_future_lessons()
    {
        var admin = await CreateAdminClientAsync();
        var seeded = await SeedLessonAsync(admin, "growth-line");
        using var teacher = await LoginTeacherAsync(seeded.TeacherEmail, seeded.TeacherTemporaryPassword);
        var lessonIds = await GetLessonIdsAsync(admin, seeded.TeacherId);
        await MoveLessonAsync(lessonIds[0], daysAgo: 21);
        await MoveLessonAsync(lessonIds[1], daysAgo: 14);
        await MoveLessonAsync(lessonIds[2], daysAgo: 7);
        var rated = await CreateNoteAsync(teacher, lessonIds[0], "Gam temiz.", rating: 5);
        Assert.Equal(5, rated.Rating);
        // Derecesiz not: hızlı not cümlesinden Eksik çıkarılır.
        await CreateNoteAsync(teacher, lessonIds[1], "Ödevini yapmamış.");
        await CreateNoteAsync(teacher, lessonIds[2], "Aynı bölümde çalıştık.");

        var response = await admin.GetAsync($"/api/students/{seeded.StudentId}/growth");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var growth = (await response.Content.ReadFromJsonAsync<StudentGrowth.Response>(TestJson.Options))!;

        Assert.Equal(85, growth.TakdirScore);
        var track = Assert.Single(growth.Tracks);
        Assert.Equal(seeded.InstrumentName, track.InstrumentName);
        Assert.Equal(3, track.Points.Count);
        Assert.Equal([60, 58, 58], track.Points.Select(point => point.Score));
        Assert.Equal([GrowthPointKind.Rated, GrowthPointKind.Rated, GrowthPointKind.Unrated], track.Points.Select(point => point.Kind));
        Assert.True(track.Points[1].RatingInferred);
        Assert.Equal("Ödevini yapmamış.", track.Points[1].Note);
        Assert.Equal(58, track.Score);
        Assert.Equal(GrowthTrack.LessonsToTakdir(58, GrowthTrack.Good), track.LessonsToTakdirGood);

        var invalid = await teacher.PostAsJsonAsync(
            $"/api/lessons/{lessonIds[0]}/notes",
            new LessonNotes.CreateRequest(null, "Not", null, null, Rating: 7));
        Assert.Equal(HttpStatusCode.BadRequest, invalid.StatusCode);
    }

    private async Task MoveLessonAsync(Guid lessonId, int daysAgo)
    {
        var startAt = DateTimeOffset.UtcNow.AddDays(-daysAgo).AddHours(-2);
        await using var db = await _factory.CreateDbContextAsync();
        await db.Lessons.Where(lesson => lesson.Id == lessonId).ExecuteUpdateAsync(set => set
            .SetProperty(lesson => lesson.StartAt, startAt)
            .SetProperty(lesson => lesson.EndAt, startAt.AddMinutes(45)));
    }

    private static async Task<List<Guid>> GetLessonIdsAsync(HttpClient admin, Guid teacherId)
    {
        var response = await admin.GetAsync(
            $"/api/calendar?from={Uri.EscapeDataString(DateTimeOffset.UtcNow.AddDays(-1).ToString("O"))}" +
            $"&to={Uri.EscapeDataString(DateTimeOffset.UtcNow.AddDays(90).ToString("O"))}" +
            $"&teacherId={teacherId}");
        response.EnsureSuccessStatusCode();
        var lessons = await response.Content.ReadFromJsonAsync<List<Calendar.LessonResponse>>(TestJson.Options);
        return lessons!.OrderBy(item => item.StartAt).Select(item => item.Id).ToList();
    }

    private static async Task CreateNotesAsync(HttpClient teacher, Guid lessonId, int count, string prefix)
    {
        for (var index = 1; index <= count; index++)
            await CreateNoteAsync(teacher, lessonId, $"{prefix} {index}.");
    }

    private static async Task<StudentProgressSummary.Response> GetSummariesAsync(HttpClient client, Guid studentId)
    {
        var response = await client.GetAsync($"/api/students/{studentId}/progress-summaries");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<StudentProgressSummary.Response>(TestJson.Options))!;
    }

    private WebApplicationFactory<Program> WithSummaryGenerator(IProgressSummaryGenerator generator) =>
        _factory.WithWebHostBuilder(builder => builder.ConfigureTestServices(services =>
        {
            services.RemoveAll<IProgressSummaryGenerator>();
            services.AddSingleton(generator);
        }));

    private sealed class FakeSummaryGenerator : IProgressSummaryGenerator
    {
        private readonly List<ProgressSummaryRequest> _requests = [];

        public bool Fail { get; set; }
        public bool IsAvailable => true;
        public string ModelName => "fake-model";
        public IReadOnlyList<ProgressSummaryRequest> Requests { get { lock (_requests) return _requests.ToList(); } }

        public Task<ProgressSummaryResult> GenerateAsync(ProgressSummaryRequest request, CancellationToken cancellationToken = default)
        {
            int count;
            lock (_requests)
            {
                _requests.Add(request);
                count = _requests.Count;
            }
            return Task.FromResult(Fail
                ? new ProgressSummaryResult(false, null, "sağlayıcı hatası")
                : new ProgressSummaryResult(true, $"Yorum #{count}", null));
        }
    }

    private static async Task<LessonNotes.LessonNoteResponse> CreateNoteAsync(HttpClient teacher, Guid lessonId, string note, int? rating = null)
    {
        var response = await teacher.PostAsJsonAsync(
            $"/api/lessons/{lessonId}/notes",
            new LessonNotes.CreateRequest(null, note, null, null, Rating: rating));
        response.EnsureSuccessStatusCode();
        return (await response.Content.ReadFromJsonAsync<LessonNotes.LessonNoteResponse>(TestJson.Options))!;
    }

    private async Task<HttpClient> CreateAdminClientAsync(WebApplicationFactory<Program>? factory = null)
    {
        var client = (factory ?? _factory).CreateClient();
        var response = await client.PostAsJsonAsync(
            "/api/auth/login",
            new Login.Request("admin@test.local", "Test1234!"));
        response.EnsureSuccessStatusCode();
        return client;
    }

    private async Task<HttpClient> LoginTeacherAsync(string email, string temporaryPassword, WebApplicationFactory<Program>? factory = null)
    {
        var client = (factory ?? _factory).CreateClient();
        var response = await client.PostAsJsonAsync(
            "/api/auth/login",
            new Login.Request(email, temporaryPassword));
        response.EnsureSuccessStatusCode();
        return client;
    }

    private static async Task<SeededLesson> SeedLessonAsync(HttpClient admin, string suffix)
    {
        var instruments = await (await admin.GetAsync("/api/instruments"))
            .Content.ReadFromJsonAsync<List<Instruments.InstrumentResponse>>(TestJson.Options);
        var piano = instruments!.Single(instrument => instrument.Code == "PIANO");

        var teacherEmail = $"teacher-{suffix}@test.local";
        var teacher = (await (await admin.PostAsJsonAsync(
                "/api/teachers",
                new Teachers.CreateRequest($"Öğretmen{suffix}", "Soyad", [piano.Id], teacherEmail)))
            .Content.ReadFromJsonAsync<Teachers.CreateResponse>(TestJson.Options))!;

        var student = (await (await admin.PostAsJsonAsync(
                "/api/students",
                new Students.CreateRequest($"Öğrenci{suffix}", "Soyad", new DateOnly(2014, 1, 1))))
            .Content.ReadFromJsonAsync<Students.StudentResponse>(TestJson.Options))!;

        var enrollment = (await (await admin.PostAsJsonAsync(
                $"/api/students/{student.Id}/enrollments",
                new Enrollments.CreateRequest(teacher.Teacher.Id, piano.Id, DateOnly.FromDateTime(DateTime.UtcNow))))
            .Content.ReadFromJsonAsync<Enrollments.EnrollmentResponse>(TestJson.Options))!;

        var seriesResponse = await admin.PostAsJsonAsync(
            "/api/lesson-series",
            new LessonSeriesFeatures.CreateRequest(
                enrollment.Id,
                DayOfWeek.Saturday,
                new TimeOnly(11, 0),
                45,
                DateOnly.FromDateTime(DateTime.UtcNow),
                null));
        Assert.Equal(HttpStatusCode.Created, seriesResponse.StatusCode);

        var calendarResponse = await admin.GetAsync(
            $"/api/calendar?from={Uri.EscapeDataString(DateTimeOffset.UtcNow.AddDays(-1).ToString("O"))}" +
            $"&to={Uri.EscapeDataString(DateTimeOffset.UtcNow.AddDays(90).ToString("O"))}" +
            $"&teacherId={teacher.Teacher.Id}");
        calendarResponse.EnsureSuccessStatusCode();
        var lessons = await calendarResponse.Content.ReadFromJsonAsync<List<Calendar.LessonResponse>>(TestJson.Options);
        var lesson = lessons!.OrderBy(item => item.StartAt).First();

        return new SeededLesson(
            lesson.Id,
            student.Id,
            teacher.Teacher.Id,
            teacherEmail,
            teacher.TemporaryPassword!,
            piano.Name);
    }

    private record SeededLesson(
        Guid LessonId,
        Guid StudentId,
        Guid TeacherId,
        string TeacherEmail,
        string TeacherTemporaryPassword,
        string InstrumentName);
}
