"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { LessonAudioRecorder } from "@/components/audio-clips";
import { Icon } from "@/components/icons";
import { continuePatch, QuickNoteBar, type QuickNotePatch } from "@/components/quick-note-bar";
import { ApiError } from "@/lib/api";
import { ATTENDANCE_LABELS, ATTENDANCE_OPENS_BEFORE_MINUTES, isAttendanceOpen, useCreateChangeRequest, useCreateLessonNote, useLessonNotes, useMarkAttendance, usePreviousLessonNote, type AttendanceStatus, type LessonNoteSummary } from "@/lib/attendance";
import { buildInstrumentColorMap, INSTRUMENT_TONES, type InstrumentTone } from "@/lib/lesson-colors";
import { useStudentGuardians, whatsAppChatUrl } from "@/lib/people";
import { useCalendar, type CalendarLesson } from "@/lib/scheduling";
import { AutoGrowTextarea } from "@/components/auto-grow-textarea";

export function TeacherTodayLessons({ date = new Date() }: { date?: Date }) {
  const dateTime = date.getTime();
  const { todayStart, todayEnd, rangeEnd } = useMemo(() => {
    const start = new Date(dateTime);
    start.setHours(0, 0, 0, 0);
    const end = new Date(start);
    end.setDate(end.getDate() + 1);
    const range = new Date(start);
    range.setDate(range.getDate() + 22);
    return { todayStart: start, todayEnd: end, rangeEnd: range };
  }, [dateTime]);
  // Yalnızca seçili gün çekilir (eskiden her 15 sn'de 22 günlük takvim geliyordu - telefonda yavaş
  // ağda gereksiz yük, issue #16). Veli cevabı (Geliyor/Gelmiyor) dakikada bir tazelenir.
  const { data: rawLessons, isLoading, isError, isFetching, refetch } = useCalendar(todayStart.toISOString(), todayEnd.toISOString(), { refetchInterval: 60_000 });
  // Bir ders ertelendiğinde backend eski kaydı SİLMEZ, `Rescheduled` durumuna çevirip yeni saat
  // için ayrı bir satır açar (denetim izi - CLAUDE.md). Bugünden başka bir güne taşınan bir ders,
  // bu filtre olmadan hâlâ "bugün" listesinde normal bir ders gibi görünüp yoklama/not almaya
  // açık kalırdı.
  const allLessons = useMemo(() => rawLessons?.filter((lesson) => lesson.status !== "Rescheduled") ?? [], [rawLessons]);
  const lessons = allLessons;
  // "Sıradaki ders" yalnızca o gün ders yoksa ve bir kez sorulur.
  const { data: upcoming } = useCalendar(todayEnd.toISOString(), rangeEnd.toISOString(), {
    enabled: !isLoading && !isError && allLessons.length === 0,
    refetchInterval: false,
  });
  const nextLesson = useMemo(() => (upcoming ?? [])
    .filter((lesson) => lesson.status !== "Cancelled" && lesson.status !== "Rescheduled")
    .sort((a, b) => a.startAt.localeCompare(b.startAt))[0], [upcoming]);
  const [expanded, setExpanded] = useState<{ id: string; mode: LessonMode } | null>(null);
  // Enstrüman renkleri artık dashboard'daki haftalık ızgara ile aynı paletten (lesson-colors.ts) -
  // önceden burada ayrı, karakter-hash'ine dayalı bir renk kümesi kullanılıyordu (docs/14-ui-design-prompt.md C).
  const colors = useMemo(() => buildInstrumentColorMap((lessons ?? []).map((lesson) => lesson.instrumentName)), [lessons]);

  if (isLoading) return <div className="space-y-3">{Array.from({ length: 3 }, (_, index) => <div key={index} className="skeleton h-36 rounded-2xl" />)}</div>;

  if (isError) return <div className="app-card grid min-h-52 place-items-center p-6 text-center"><div><span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-[var(--danger-soft)] text-[var(--danger-strong)]"><Icon name="alert-triangle" className="h-5 w-5" /></span><p className="mt-4 text-sm font-bold">Bugünkü dersler yüklenemedi</p><p className="mt-1 text-xs text-[var(--muted)]">Bağlantıyı kontrol edip yeniden deneyebilirsin.</p><button type="button" onClick={() => void refetch()} disabled={isFetching} className="btn btn-primary mt-4">{isFetching ? "Yükleniyor…" : "Tekrar dene"}</button></div></div>;

  if (!lessons.length) {
    const nextStart = nextLesson ? new Date(nextLesson.startAt) : null;
    return <div className="app-card grid min-h-52 place-items-center border-dashed p-6 text-center sm:p-8"><div><span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-[var(--brand-soft)] text-[var(--brand)]"><Icon name="music" className="h-6 w-6" /></span><p className="mt-4 text-sm font-bold">Bu gün dersin yok</p>{nextLesson && nextStart ? <div className="mt-3 rounded-xl bg-[var(--surface-muted)] px-4 py-3 text-left"><p className="text-micro">Sıradaki ders</p><p className="mt-1 text-sm font-bold">{nextLesson.studentName} · {nextLesson.instrumentName}</p><p className="text-meta mt-1">{nextStart.toLocaleDateString("tr-TR", { weekday: "long", day: "numeric", month: "long" })} · {nextStart.toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" })}</p></div> : <p className="mt-1 text-xs text-[var(--muted)]">Önümüzdeki 3 hafta içinde planlanmış ders yok.</p>}<Link href="/dashboard/calendar" className="btn btn-quiet mt-4">Haftalık takvimi aç</Link></div></div>;
  }

  return (
    <div className="grid gap-3 xl:grid-cols-2">
      {lessons.slice().sort((a,b) => a.startAt.localeCompare(b.startAt)).map((lesson) => {
        const tone = colors.get(lesson.instrumentName) ?? INSTRUMENT_TONES[0];
        return (
          <TodayLessonCard
            key={lesson.id}
            lesson={lesson}
            tone={tone}
            expandedMode={expanded?.id === lesson.id ? expanded.mode : null}
            onToggle={(mode) => setExpanded(expanded?.id === lesson.id && expanded.mode === mode ? null : { id: lesson.id, mode })}
            onDone={() => setExpanded(null)}
          />
        );
      })}
    </div>
  );
}

type LessonMode = "attendance" | "note" | "audio";

function TodayLessonCard({ lesson, tone, expandedMode, onToggle, onDone }: {
  lesson: CalendarLesson;
  tone: InstrumentTone;
  expandedMode: LessonMode | null;
  onToggle: (mode: LessonMode) => void;
  onDone: () => void;
}) {
  const start = new Date(lesson.startAt);
  const end = new Date(lesson.endAt);
  // Rozet takvimle gelen bilgiden beslenir; notların kendisi yalnızca kart açılınca çekilir.
  const hasNote = Boolean(lesson.hasNote);
  const attendanceTaken = lesson.status === "Completed";
  const actionClass = "pressable flex min-h-11 items-center justify-center gap-2 rounded-xl border text-xs font-bold";
  const idleClass = "border-[var(--line)] bg-white hover:bg-[var(--surface-muted)]";
  const doneClass = "border-[color:var(--success)]/40 bg-[var(--success-soft)] text-[var(--success-strong)]";
  return (
    // overflow-clip: köşe yuvarlama korunur ama kart kaydırma kabı olmaz, alttaki Kaydet
    // çubuğu telefonda ekranın altına yapışabilir (overflow-hidden sticky'yi bozuyordu).
    // min-w-0 şart: overflow-hidden ızgara öğesini kendiliğinden daraltıyordu, clip daraltmaz;
    // yoksa uzun tek satırlık metin (truncate) kartı ekrandan taşırır.
    <article className="app-card relative min-w-0 overflow-clip xl:self-start">
      <span className="absolute inset-y-0 left-0 w-[3px]" style={{ background: tone.border }} aria-hidden="true" />
      <div className="flex items-center gap-3 p-3 sm:p-4">
        <span className="flex h-14 w-16 shrink-0 flex-col items-center justify-center rounded-xl bg-[var(--surface-muted)] text-center">
          <span className="text-title tabular-nums leading-none">{start.toLocaleTimeString("tr-TR", { hour:"2-digit", minute:"2-digit" })}</span>
          <span className="mt-1 text-[.75rem] font-semibold" style={{ color: tone.text }}>{lesson.instrumentName}</span>
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2"><h2 className="truncate text-sm font-bold">{lesson.studentName}</h2><StatusBadge lesson={lesson} /></div>
          <span className="text-meta mt-1 block">{start.toLocaleTimeString("tr-TR", { hour:"2-digit", minute:"2-digit" })}–{end.toLocaleTimeString("tr-TR", { hour:"2-digit", minute:"2-digit" })}</span>
        </div>
      </div>
      {/* Yapılmış iş düğmenin kendisinde görünür: "Yoklama Al / Not Ekle" her kartta aynı
          kalınca öğretmen notunu yazdığı dersi ayırt edemiyor, zildeki "yorum bekliyor"
          hatırlatmasını yanlış sanıyor ve aynı derse ikinci not giriyordu. */}
      <div className="grid grid-cols-[1fr_1fr_auto] gap-2 border-t border-[var(--line)] p-3">
        <button onClick={() => onToggle("attendance")} aria-expanded={expandedMode === "attendance"} className={`${actionClass} ${attendanceTaken ? doneClass : idleClass}`}><Icon name={attendanceTaken ? "check" : "calendar"} className="h-4 w-4" /> {attendanceTaken ? lesson.attendanceStatus ? `Yoklama: ${ATTENDANCE_LABELS[lesson.attendanceStatus]}` : "Yoklama alındı" : "Yoklama Al"}</button>
        <button onClick={() => onToggle("note")} aria-expanded={expandedMode === "note"} className={`${actionClass} ${hasNote ? doneClass : idleClass}`}><Icon name={hasNote ? "check" : "note"} className="h-4 w-4" /> {hasNote ? "Not girildi" : "Not Ekle"}</button>
        {/* Ses Defteri (issue #52): dersin sonunda kısa çalış kaydı. */}
        <button onClick={() => onToggle("audio")} aria-expanded={expandedMode === "audio"} aria-label="Ses kaydı al" title="Ses kaydı al" className={`${actionClass} ${idleClass} px-3`}><Icon name="mic" className="h-4 w-4" /><span className="max-sm:sr-only">Kayıt</span></button>
      </div>
      {expandedMode === "audio" && lesson.status !== "Cancelled" && <LessonAudioRecorder lessonId={lesson.id} studentId={lesson.studentId} studentName={lesson.studentName} />}
      {expandedMode && expandedMode !== "audio" && <LessonActions lesson={lesson} initialMode={expandedMode} onDone={onDone} />}
    </article>
  );
}

function SavedNote({ note }: { note: LessonNoteSummary }) {
  const rows = [
    ["Not", note.note],
    ["Çalışılan", note.practiced],
    ["Ödev", note.homework],
    ["Sonraki hedef", note.nextGoal],
    ["Eser", note.pieceTitle],
  ].filter((row): row is [string, string] => Boolean(row[1]));
  return (
    <div className="rounded-xl border border-[var(--line)] bg-white p-3 text-xs">
      <p className="text-meta mb-1.5 flex items-center gap-1.5 font-bold"><Icon name="check" className="h-3.5 w-3.5 text-[var(--success-strong)]" /> Kaydedilen not · {new Date(note.createdAt).toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" })}</p>
      <dl className="space-y-1">
        {rows.map(([label, value]) => <div key={label}><dt className="inline font-bold">{label}: </dt><dd className="inline whitespace-pre-line text-[#5c4d3f]">{value}</dd></div>)}
      </dl>
    </div>
  );
}

function StatusBadge({ lesson }: { lesson: CalendarLesson }) {
  const config: Record<CalendarLesson["status"], { label: string; className: string }> = {
    Normal: { label: "Planlandı", className: "bg-[var(--success-soft)] text-[var(--success-strong)]" },
    Rescheduled: { label: "Ertelendi", className: "bg-[var(--warning-soft)] text-[var(--warning-strong)]" },
    Cancelled: { label: "İptal", className: "bg-[var(--danger-soft)] text-[var(--danger-strong)]" },
    Completed: { label: "Tamamlandı", className: "bg-[#e6dcf6] text-[#4b3777]" },
    Makeup: { label: "Telafi", className: "bg-[#e0dbc4] text-[#48521f]" },
  };
  const rsvp = lesson.status === "Normal" && lesson.rsvpResponse === "Attending"
    ? { label: "Geliyor", className: "bg-[var(--success-soft)] text-[var(--success-strong)]" }
    : lesson.status === "Normal" && lesson.rsvpResponse === "AttendingLate"
      ? { label: "Geç kalacak", className: "bg-[var(--warning-soft)] text-[var(--warning-strong)]" }
      : lesson.status === "Normal" && lesson.rsvpResponse === "NotAttending"
        ? { label: "Gelmiyor", className: "bg-[var(--danger-soft)] text-[var(--danger-strong)]" }
        : lesson.status === "Normal"
          ? { label: "Cevap yok", className: "bg-[var(--warning-soft)] text-[var(--warning-strong)]" }
          : config[lesson.status];
  return <span className={`shrink-0 rounded-full px-2 py-1 text-[.75rem] font-bold ${rsvp.className}`}>{rsvp.label}</span>;
}

// Yarım kalan not taslağı sekme kapanana kadar saklanır: kart kapanınca ya da sayfa değişince
// yazılanlar kayboluyordu, oysa çevrimdışı uyarısı "yazdıkların korunur" diyor (issue #16).
// Kalıcı kayıt değil - yalnızca bu cihazdaki bu sekme için kolaylık.
interface LessonDraft { status: AttendanceStatus | null; note: string; practiced: string; homework: string; nextGoal: string; rating: number | null }
const EMPTY_DRAFT: LessonDraft = { status: null, note: "", practiced: "", homework: "", nextGoal: "", rating: null };
const draftKey = (lessonId: string) => `abdera.lessonDraft:${lessonId}`;

function readDraft(lessonId: string): LessonDraft {
  try {
    const raw = window.sessionStorage.getItem(draftKey(lessonId));
    return raw ? { ...EMPTY_DRAFT, ...(JSON.parse(raw) as Partial<LessonDraft>) } : EMPTY_DRAFT;
  } catch {
    return EMPTY_DRAFT;
  }
}

function writeDraft(lessonId: string, draft: LessonDraft) {
  try {
    const empty = !draft.status && !draft.note && !draft.practiced && !draft.homework && !draft.nextGoal && !draft.rating;
    if (empty) window.sessionStorage.removeItem(draftKey(lessonId));
    else window.sessionStorage.setItem(draftKey(lessonId), JSON.stringify(draft));
  } catch {
    // Depolama kapalı (gizli mod): taslak yalnızca ekranda kalır.
  }
}

// Kartın içinden veliyi tek dokunuşla aramak/yazmak: eskiden Öğrenciler → aç → Veliler yolundaydı.
// Veliler yalnızca kart açılınca çekilir.
function GuardianContact({ studentId }: { studentId: string }) {
  const { data: guardians } = useStudentGuardians(studentId);
  const guardian = guardians?.find((item) => item.isPrimary) ?? guardians?.[0];
  if (!guardian) return null;
  const name = `${guardian.firstName} ${guardian.lastName}`;
  return (
    <div className="flex items-center gap-2 rounded-xl bg-white px-3 py-2">
      <span className="min-w-0 flex-1 truncate text-xs"><span className="font-bold">{name}</span>{guardian.relationship && <span className="text-[var(--muted)]"> · {guardian.relationship}</span>}</span>
      <a href={`tel:${guardian.phoneNumber}`} aria-label={`${name} ara`} title="Ara" className="icon-btn icon-btn-quiet shrink-0"><Icon name="phone" className="h-4 w-4" /></a>
      <a href={whatsAppChatUrl(guardian.phoneNumber)} target="_blank" rel="noopener noreferrer" aria-label={`${name} için WhatsApp'tan yaz`} title="WhatsApp'tan yaz" className="icon-btn icon-btn-quiet shrink-0 text-[#1f9e55]"><Icon name="whatsapp" className="h-4 w-4" /></a>
    </div>
  );
}

function LessonActions({ lesson, initialMode, onDone }: { lesson: CalendarLesson; initialMode: "attendance" | "note"; onDone: () => void }) {
  const markAttendance = useMarkAttendance(lesson.id);
  const createNote = useCreateLessonNote(lesson.id);
  const createChangeRequest = useCreateChangeRequest(lesson.id);
  const { data: notesData, isLoading: notesLoading } = useLessonNotes(lesson.id);
  const notes: LessonNoteSummary[] = notesData ?? [];
  const { data: previousData } = usePreviousLessonNote(lesson.id);
  const previous = previousData?.previous ?? null;
  const [initialDraft] = useState(() => readDraft(lesson.id));
  const [status, setStatus] = useState<AttendanceStatus | null>(lesson.status === "Completed" ? null : initialDraft.status);
  const [practiced, setPracticed] = useState(initialDraft.practiced);
  const [note, setNote] = useState(initialDraft.note);
  const [homework, setHomework] = useState(initialDraft.homework);
  const [nextGoal, setNextGoal] = useState(initialDraft.nextGoal);
  const [rating, setRating] = useState<number | null>(initialDraft.rating);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [showChangeForm, setShowChangeForm] = useState(false);
  // Notu girilmiş derste form kapalı başlar, önce kaydedilen not görünür: aynı notun yanlışlıkla
  // ikinci kez gönderilmesini önler. Ek not bilinçli olarak "Ek not yaz" ile açılır.
  const [writeExtraNote, setWriteExtraNote] = useState(false);
  // Yanlış girilen yoklama ("Gelmedi" yerine "Mazeretli") buradan düzeltilir; sunucu aynı uçta
  // düzeltmeyi audit'e yazar ve telafi hakkını yeni duruma göre açar ya da geri alır.
  const [correcting, setCorrecting] = useState(false);
  const disabled = lesson.status === "Cancelled";
  // Yoklaması girilmiş (tamamlanmış) derse yalnızca not eklenir - notu sonradan yazmak
  // "Yorum bekleyen dersler" hatırlatmasının istediği şey, bu yüzden kart kilitlenmez.
  const attendanceTaken = lesson.status === "Completed";
  const showStatusPicker = !attendanceTaken || correcting;
  // Gün şeridinden ileri bir gün seçilince yoklama kapalı kalır; hazırlık notu yine yazılabilir.
  const attendanceOpen = isAttendanceOpen(lesson.startAt);
  const restoredDraft = Boolean(initialDraft.note || initialDraft.practiced || initialDraft.homework || initialDraft.nextGoal);

  useEffect(() => {
    if (!saved) writeDraft(lesson.id, { status: correcting ? null : status, note, practiced, homework, nextGoal, rating });
  }, [lesson.id, status, note, practiced, homework, nextGoal, rating, saved, correcting]);

  function applyQuick(patch: QuickNotePatch) {
    if (patch.note !== undefined) setNote(patch.note);
    if (patch.practiced !== undefined) setPracticed(patch.practiced);
    if (patch.homework !== undefined) setHomework(patch.homework);
    if (patch.nextGoal !== undefined) setNextGoal(patch.nextGoal);
    if (patch.rating !== undefined) setRating(patch.rating);
  }

  async function handleSave() {
    const statusChanged = status !== null && !(correcting && status === lesson.attendanceStatus);
    if (correcting && !statusChanged && !practiced && !note && !homework && !nextGoal) {
      setCorrecting(false);
      return;
    }
    if (!status && !practiced && !note && !homework && !nextGoal) {
      setError(initialMode === "attendance" && !attendanceTaken && attendanceOpen ? "Yoklama durumu seçmelisin." : "Kaydetmek için kısa bir not eklemelisin.");
      return;
    }
    // AN11: Geldi seçilince öğrenci yorumu zorunlu (derse daha önce yazılmış yorum sayılır).
    if (status === "Present" && statusChanged && !note.trim() && !notes.some((item) => item.note)) {
      setError("Geldi olarak kaydetmek için öğrenci hakkında yorum yazmalısın.");
      return;
    }
    setError(null);
    try {
      if (status && statusChanged) await markAttendance.mutateAsync({ status, note: note || undefined });
      // Derece yalnızca bir notla birlikte kaydedilir; metinsiz not açılmaz.
      if (practiced || note || homework || nextGoal) await createNote.mutateAsync({ practiced: practiced || undefined, note: note || undefined, homework: homework || undefined, nextGoal: nextGoal || undefined, rating: rating ?? undefined });
      writeDraft(lesson.id, EMPTY_DRAFT);
      setSaved(true);
      window.setTimeout(onDone, 650);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail ?? err.title : "Kaydedilemedi.");
    }
  }

  if (disabled) return <div className="border-t border-[var(--line)] bg-[var(--surface-muted)] p-4 text-xs text-[var(--muted)]">Bu ders iptal edildi; yeni işlem yapılamaz.</div>;

  if (notesLoading && lesson.hasNote) return <div className="border-t border-[var(--line)] bg-[var(--surface-muted)] p-4"><div className="skeleton h-20 rounded-xl" /></div>;

  if (notes.length && !writeExtraNote && !correcting && !saved && (initialMode === "note" || attendanceTaken)) {
    return (
      <div className="space-y-3 border-t border-[var(--line)] bg-[var(--surface-muted)] p-4">
        <GuardianContact studentId={lesson.studentId} />
        {notes.slice(0, 2).map((item) => <SavedNote key={item.id} note={item} />)}
        {notes.length > 2 && <p className="text-meta">Bu derste {notes.length - 2} not daha var; tamamı Gelişim ekranında.</p>}
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => setWriteExtraNote(true)} className="btn btn-quiet"><Icon name="plus" className="h-4 w-4" /> Ek not yaz</button>
          {attendanceTaken && <button type="button" onClick={() => { setCorrecting(true); setStatus(lesson.attendanceStatus ?? null); }} className="btn btn-quiet">Yoklamayı düzelt</button>}
          <Link href="/dashboard/progress" className="btn btn-quiet">Gelişim ekranında aç</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3 border-t border-[var(--line)] bg-[var(--surface-muted)] p-4">
      {saved ? <p className="flex items-center gap-2 rounded-xl bg-[var(--success-soft)] p-3 text-xs font-bold text-[var(--success-strong)]"><Icon name="check" className="h-4 w-4" /> Ders bilgileri kaydedildi.</p> : (
        <>
          <GuardianContact studentId={lesson.studentId} />
          {restoredDraft && <p className="text-meta">Yarım kalan notun geri getirildi.</p>}
          {/* Ders arasında en sık iş: öğrenci geldi, geçen dersin çalışmasına devam edildi.
              Tek dokunuş Geldi'yi seçer ve önceki dersin "Ne çalışıldı / Ödev / Hedef"ini
              boş alanlara aktarır; Kaydet ile biter (issue #16). */}
          {showStatusPicker && !correcting && attendanceOpen && previous && status === null && (
            <button type="button" onClick={() => { setStatus("Present"); applyQuick(continuePatch(previous, { note, practiced, homework, nextGoal })); }} className="pressable flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[var(--success-strong)] px-3 text-sm font-bold text-white">
              <Icon name="check" className="h-4 w-4" /> Geldi + önceki dersten devam
            </button>
          )}
          {!showStatusPicker ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white p-3 text-xs font-semibold text-[var(--muted)]">
              <p className="flex items-center gap-2"><Icon name="check" className="h-4 w-4 text-[var(--success-strong)]" /> {lesson.attendanceStatus ? `Yoklama: ${ATTENDANCE_LABELS[lesson.attendanceStatus]}` : "Yoklama alındı"}; bu derse not ekleyebilirsin.</p>
              <button type="button" onClick={() => { setCorrecting(true); setStatus(lesson.attendanceStatus ?? null); }} className="font-bold text-[var(--brand)] underline-offset-2 hover:underline">Düzelt</button>
            </div>
          ) : !attendanceOpen ? (
            <p className="rounded-xl bg-white p-3 text-xs font-semibold text-[var(--muted)]">Yoklama ders başlamadan {ATTENDANCE_OPENS_BEFORE_MINUTES} dk önce açılır; şimdilik hazırlık notu yazabilirsin.</p>
          ) : <div>
            <p className="mb-2 text-[.75rem] font-bold text-[var(--muted)]">{correcting ? "Yoklamayı düzelt" : "Yoklama"}</p>
            <div className="grid grid-cols-3 gap-2">
              {(["Present","Absent","Excused"] as const).map((item) => {
                const active = status === item;
                return <button key={item} type="button" aria-pressed={active} onClick={() => setStatus(item)} className={`pressable min-h-11 rounded-xl border px-2 text-[.75rem] font-bold ${active ? item === "Present" ? "border-[color:var(--success)] bg-[var(--success-soft)] text-[var(--success-strong)]" : item === "Absent" ? "border-[color:var(--danger)] bg-[var(--danger-soft)] text-[var(--danger-strong)]" : "border-[color:var(--warning)] bg-[var(--warning-soft)] text-[var(--warning-strong)]" : "border-[var(--line)] bg-white text-[var(--muted)]"}`}>{ATTENDANCE_LABELS[item]}</button>;
              })}
            </div>
            {correcting && <p className="text-meta mt-2">Mazeretli&apos;ye çevrilen derse 21 günlük telafi hakkı açılır; Mazeretli&apos;den çıkarsan kullanılmamış hak geri alınır.</p>}
          </div>}
          <QuickNoteBar lessonId={lesson.id} draft={{ note, practiced, homework, nextGoal, rating }} onApply={applyQuick} />
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="sm:col-span-2"><span className="text-meta mb-1.5 block font-bold">Öğretmen notu <span className="font-medium">· yalnızca ekip görür{status === "Present" ? " · Geldi için zorunlu" : ""}</span></span><AutoGrowTextarea value={note} onChange={(event) => setNote(event.target.value)} rows={2} placeholder="Bugünkü ilerleme, dikkat edilmesi gerekenler…" className="field text-xs" /></label>
            <label><span className="text-meta mb-1.5 block font-bold">Ne çalışıldı?</span><AutoGrowTextarea rows={1} value={practiced} onChange={(event) => setPracticed(event.target.value)} className="field text-xs" placeholder="Örn. Gam ve etüt" /></label>
            <label><span className="text-meta mb-1.5 block font-bold">Ödev</span><AutoGrowTextarea rows={1} value={homework} onChange={(event) => setHomework(event.target.value)} className="field text-xs" placeholder="Bir sonraki derse kadar" /></label>
            <label className="sm:col-span-2"><span className="text-meta mb-1.5 block font-bold">Sonraki hedef</span><AutoGrowTextarea rows={1} value={nextGoal} onChange={(event) => setNextGoal(event.target.value)} className="field text-xs" placeholder="Bir sonraki dersin odağı" /></label>
          </div>
          {error && <p role="alert" className="rounded-xl bg-[var(--danger-soft)] p-3 text-xs font-semibold text-[var(--danger-strong)]">{error}</p>}
          {showChangeForm && <ChangeRequestForm onSubmit={async (proposedStartAt, proposedEndAt, reason) => { await createChangeRequest.mutateAsync({ proposedStartAt, proposedEndAt, reason }); setShowChangeForm(false); }} />}
          {/* Kaydet telefonda ekranın altına (alt menünün üstüne) yapışır: form uzun, eskiden
              kaydetmek için her derste aşağı kaydırmak gerekiyordu. */}
          <div className="sticky z-10 -mx-4 -mb-4 flex flex-wrap items-center gap-2 border-t border-[var(--line)] bg-[var(--surface-muted)]/95 px-4 py-3 backdrop-blur max-lg:bottom-[calc(4rem+env(safe-area-inset-bottom))] lg:bottom-0">
            <button type="button" onClick={handleSave} disabled={markAttendance.isPending || createNote.isPending} className="btn btn-primary">{markAttendance.isPending || createNote.isPending ? "Kaydediliyor…" : "Kaydet"}</button>
            {!attendanceTaken && <button type="button" onClick={() => setShowChangeForm((value) => !value)} className="btn btn-quiet">Ders değişikliği iste</button>}
          </div>
        </>
      )}
    </div>
  );
}

function ChangeRequestForm({ onSubmit }: { onSubmit: (start: string, end: string, reason?: string) => Promise<void> }) {
  const [date, setDate] = useState("");
  const [time, setTime] = useState("18:00");
  const [durationMinutes, setDurationMinutes] = useState(45);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    try {
      const start = new Date(`${date}T${time}:00`);
      await onSubmit(start.toISOString(), new Date(start.getTime() + durationMinutes * 60000).toISOString(), reason || undefined);
      setSent(true);
    } catch (err) { setError(err instanceof ApiError ? err.detail ?? err.title : "Talep gönderilemedi."); }
  }

  if (sent) return <p className="rounded-xl bg-[var(--success-soft)] p-3 text-xs font-bold text-[var(--success-strong)]">Talep gönderildi; yönetici onayı bekleniyor.</p>;
  return (
    <form onSubmit={handleSubmit} className="grid gap-3 rounded-2xl border border-[var(--line)] bg-white p-3 sm:grid-cols-2">
      <label className="form-label">Önerilen gün<input type="date" value={date} onChange={(event) => setDate(event.target.value)} required className="field text-xs" /></label>
      <label className="form-label">Önerilen saat<input type="time" value={time} onChange={(event) => setTime(event.target.value)} required className="field text-xs" /></label>
      <label className="form-label">Süre (dk)<input type="number" inputMode="numeric" min={15} step={15} value={durationMinutes} onChange={(event) => setDurationMinutes(Number(event.target.value))} className="field text-xs" /></label>
      <label className="form-label">Sebep <span className="font-medium">· opsiyonel</span><input value={reason} onChange={(event) => setReason(event.target.value)} className="field text-xs" /></label>
      <button type="submit" className="btn btn-primary sm:col-span-2">Talebi gönder</button>
      {error && <p role="alert" className="text-xs font-semibold text-[var(--danger-strong)] sm:col-span-2">{error}</p>}
    </form>
  );
}
