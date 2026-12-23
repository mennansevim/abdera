"use client";

import { Suspense, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { StudentAudioClipsPanel } from "@/components/audio-clips";
import { Icon } from "@/components/icons";
import { Modal, PageHeader } from "@/components/ui";
import { byDisplayName, useStudents, useTeacherOverviews } from "@/lib/people";
import { useStudentProgress } from "@/lib/progress";
import { buildPieceInsights } from "@/lib/progress-analysis";
import { useCalendar } from "@/lib/scheduling";
import { useMe } from "@/lib/use-auth";
import { PendingLessonNotes } from "../pending-lesson-notes";
import { formatDate } from "./format";
import { PiecesCard } from "./pieces-card";
import { ProgressComposer } from "./progress-composer";
import { ProgressOverview } from "./progress-overview";
import { StudentPicker } from "./student-picker";
import { TermReportsCard } from "./term-reports-card";
import { Timeline, useTimelineView } from "./timeline";

// Öğrenci sayfasındaki "Gelişim" bağlantısı (student-detail.tsx) ?studentId= ile buraya
// yönlendirir - useSearchParams App Router'da bir Suspense sınırı ister, o yüzden asıl
// içerik ayrı bir bileşende.
export default function ProgressPage() {
  return (
    <Suspense>
      <ProgressPageContent />
    </Suspense>
  );
}

// Ekran çoğunlukla öğretmenin telefonundan, ders arasında açılır; asıl soru "bu öğrenci şu an ne
// çalışıyor, son derste ne oldu?". Sıra (docs/10-decisions.md AS5 + BD3): öğrenci başlıkta →
// gelişim çizgisi, yanında puan ve güncel ödev/hedef → 4 haftalık yorumlar → solda ders ders
// akış, sağda öğrencinin eserleri, karnesi ve ses kayıtları.
function ProgressPageContent() {
  const { data: me } = useMe();
  const canWrite = me?.role === "Teacher";
  const isAdmin = me?.role === "Admin";
  const { data: students, isLoading: studentsLoading, isError: studentsError, isFetching: studentsFetching, refetch: refetchStudents } = useStudents();
  // Yönetici önce öğretmeni seçip yalnızca onun öğrencileri arasında gezinebilsin diye
  // (~150 öğrencilik tek liste yavaş). Öğretmen oturumunda /api/students zaten yalnızca kendi
  // öğrencilerini döndürür, seçici gösterilmez; /api/teachers/overview de yalnızca Admin'e açık.
  const { data: teacherOverviews } = useTeacherOverviews(isAdmin);
  const searchParams = useSearchParams();
  // Yalnızca ilk yüklemede okunur (deep-link) - sonrasında seçim tamamen kullanıcı
  // etkileşimiyle yönetilir, URL'i her seçimde güncellemeye gerek yok.
  const [selectedStudentId, setSelectedStudentId] = useState(() => searchParams.get("studentId") ?? "");
  // Oturumda saklanmaz: deep-link ile gelen öğrenci, hatırlanan bir öğretmenin listesinde
  // yoksa sessizce başka öğrenciye düşerdi.
  const [rosterTeacherId, setRosterTeacherId] = useState("all");
  const [showComposer, setShowComposer] = useState(false);

  // Yalnızca aktif öğrencisi olan öğretmenler listelenir; sayı seçenekte görünür.
  const rosters = useMemo(() => {
    const teachers = byDisplayName((teacherOverviews ?? []).map((overview) => overview.teacher));
    const studentIdsByTeacher = new Map((teacherOverviews ?? []).map((overview) => [overview.teacher.id, new Set(overview.students.map((item) => item.studentId))]));
    return teachers
      .map((teacher) => ({ teacher, studentIds: studentIdsByTeacher.get(teacher.id) ?? new Set<string>() }))
      .filter((roster) => roster.studentIds.size > 0);
  }, [teacherOverviews]);
  const activeRoster = rosters.find((roster) => roster.teacher.id === rosterTeacherId);
  const visibleStudents = useMemo(
    () => (activeRoster ? (students ?? []).filter((student) => activeRoster.studentIds.has(student.id)) : students ?? []),
    [activeRoster, students]);
  // Öğretmen değişince seçili öğrenci onun listesinde yoksa listenin ilkine geçilir.
  const activeStudentId = visibleStudents.some((student) => student.id === selectedStudentId) ? selectedStudentId : visibleStudents[0]?.id ?? "";
  const activeStudent = visibleStudents.find((student) => student.id === activeStudentId);
  const { data: progress, isLoading: progressLoading, isError: progressError, isFetching: progressFetching, refetch: refetchProgress } = useStudentProgress(activeStudentId);

  const calendarRange = useMemo(() => {
    const now = new Date();
    const from = new Date(now);
    from.setDate(from.getDate() - 70);
    const to = new Date(now);
    to.setDate(to.getDate() + 20);
    return { from: from.toISOString(), to: to.toISOString() };
  }, []);
  const { data: calendarLessons } = useCalendar(calendarRange.from, calendarRange.to);

  const studentLessons = useMemo(() => (calendarLessons ?? [])
    .filter((lesson) => lesson.studentId === activeStudentId && lesson.status !== "Rescheduled" && lesson.status !== "Cancelled")
    .sort((a, b) => b.startAt.localeCompare(a.startAt)), [activeStudentId, calendarLessons]);

  const entries = useMemo(() => [...(progress?.entries ?? [])].sort((a, b) => b.lessonStartAt.localeCompare(a.lessonStartAt)), [progress?.entries]);
  const pieces = useMemo(() => buildPieceInsights(entries), [entries]);
  const timeline = useTimelineView(entries);

  // Başka öğrenciye geçince yarım kalan not penceresi ve kayıt türü sekmesi baştan başlar.
  function resetForStudentChange() {
    setShowComposer(false);
    timeline.setKind("all");
  }

  const openComposer = canWrite ? () => setShowComposer(true) : undefined;
  const description = !activeStudent || progressLoading || progressError
    ? "Ders notları, ödevler ve çalışılan eserler."
    : progress?.lastEntryAt
      ? `Son kayıt ${formatDate(progress.lastEntryAt, true)} · ${entries.length} ders notu`
      : "Henüz gelişim kaydı yok";

  return (
    <div className="space-y-3">
      <PageHeader
        title="Gelişim günlüğü"
        description={description}
        actions={studentsLoading ? <div className="skeleton h-11 w-full rounded-xl sm:w-72" /> : activeStudent && (
          <StudentPicker
            students={visibleStudents}
            student={activeStudent}
            rosters={isAdmin ? rosters : undefined}
            rosterTeacherId={activeRoster ? rosterTeacherId : "all"}
            onRosterChange={(teacherId) => { setRosterTeacherId(teacherId); resetForStudentChange(); }}
            onSelect={(studentId) => { setSelectedStudentId(studentId); resetForStudentChange(); }}
            onAdd={openComposer}
          />
        )}
      />

      {studentsError && (
        <div className="flex items-center justify-between gap-3 rounded-[1.35rem] bg-[var(--danger-soft)] p-4">
          <p className="text-sm font-bold text-[var(--danger-strong)]">Öğrenciler yüklenemedi</p>
          <button type="button" onClick={() => void refetchStudents()} disabled={studentsFetching} className="btn btn-quiet disabled:opacity-50">{studentsFetching ? "Yükleniyor…" : "Tekrar dene"}</button>
        </div>
      )}

      {activeStudent && <ProgressOverview key={`overview-${activeStudent.id}`} studentId={activeStudent.id} entries={entries} />}

      {/* Ana ekrandan buraya taşındı (kullanıcı isteği: "bildirimleri ana ekrandan kaldır").
          Liste yalnızca öğretmen hesabında vardır; yönetici için uç 403 döner. Grafik en üstte
          kalsın diye gelişim çizgisinin altında durur. */}
      {canWrite && <PendingLessonNotes />}

      {!studentsLoading && !studentsError && !activeStudent ? (
        <div className="app-card grid min-h-64 place-items-center p-8 text-center">
          <div>
            <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-[var(--brand-soft)] text-[var(--brand)]"><Icon name="students" className="h-6 w-6" /></span>
            <p className="mt-4 text-sm font-bold">Gelişimi izlenecek öğrenci yok</p>
            <p className="mt-1 text-xs text-[var(--muted)]">Öğrenci eklendiğinde gelişim günlüğü burada açılır.</p>
          </div>
        </div>
      ) : activeStudent && (
        <>
          {canWrite && (
            <Modal open={showComposer} title="Yeni gelişim notu" description="Kayıt eklendiğinde özet otomatik yenilenir." onClose={() => setShowComposer(false)}>
              <ProgressComposer studentId={activeStudent.id} lessons={studentLessons} onClose={() => setShowComposer(false)} />
            </Modal>
          )}

          {/* Telefonda sıra: eserler ve karne → ders kayıtları → ses kayıtları. Geniş ekranda
              akış solda iki satır boyunca iner, ses kayıtları sağ sütunda eserlerin altına oturur;
              ikinci satırın 1fr olması sağ sütunda boşluk açılmasını önler. */}
          <div className="grid items-start gap-3 xl:grid-cols-[minmax(0,1fr)_21rem] xl:grid-rows-[auto_1fr]">
            <div className="min-w-0 space-y-3 xl:col-start-2 xl:row-start-1">
              {!progressLoading && !progressError && entries.length > 0 && <PiecesCard key={`pieces-${activeStudent.id}`} pieces={pieces} />}
              {(canWrite || isAdmin) && <TermReportsCard key={`reports-${activeStudent.id}`} studentId={activeStudent.id} isAdmin={isAdmin} />}
            </div>
            <Timeline
              key={activeStudent.id}
              className="xl:col-start-1 xl:row-span-2 xl:row-start-1"
              view={timeline}
              allEntries={entries}
              isLoading={progressLoading}
              isError={progressError}
              isFetching={progressFetching}
              onRetry={() => void refetchProgress()}
              studentId={activeStudent.id}
              canWrite={canWrite}
              onAdd={openComposer}
            />
            <div className="app-card min-w-0 p-4 xl:col-start-2 xl:row-start-2">
              <StudentAudioClipsPanel key={`audio-${activeStudent.id}`} studentId={activeStudent.id} isAdmin={isAdmin} />
            </div>
          </div>
        </>
      )}
    </div>
  );
}
