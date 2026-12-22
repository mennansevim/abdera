"use client";

import { Suspense, useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent, type MouseEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useRouter, useSearchParams } from "next/navigation";
import { Icon, InstrumentSilhouette, instrumentBadgeStyle } from "@/components/icons";
import { ApiError, errorMessage } from "@/lib/api";
import { ATTENDANCE_LABELS, useCancelGroupDay, useCancelLesson, useMarkAttendance, useRescheduleLesson, type AttendanceStatus } from "@/lib/attendance";
import { useMakeupCredits } from "@/lib/billing";
import { buildInstrumentColorMap, INSTRUMENT_TONES, type InstrumentTone } from "@/lib/lesson-colors";
import { useEnrollments, useInstruments, useStudents, useTeachers } from "@/lib/people";
import { useCalendar, useEndLessonSeries, useLesson, useRescheduleLessonSeries, useUpdateLesson, type CalendarLesson } from "@/lib/scheduling";
import { useMe } from "@/lib/use-auth";
import { useSessionState } from "@/lib/use-session-state";
import { computeHourWindow, layoutDayLessons, type HourWindow, type LessonLayout } from "@/lib/week-grid-layout";
import { Modal, Notice } from "@/components/ui";
import { CreateSeriesForm } from "./create-series-form";
import { MakeupScheduler, type MakeupSchedulerContext } from "./makeup-scheduler";
import { CancelledLessonsList, canRestoreLesson, RestoreLessonPanel } from "./restore-lesson-panel";
import { canSwapLesson, SwapLessonPanel } from "./swap-lesson-panel";

// Saat penceresi ve çakışma yerleşimi dashboard önizlemesiyle (dashboard/page.tsx) aynı
// paylaşılan modülden (lib/week-grid-layout.ts) gelir. Çekirdek 12:00-18:00 aralığı boşken de
// görünür; daha erken/geç ders varsa pencere o dersi kırpmamak için genişler.
const GRID_HEIGHT_REM_PER_HOUR = 3.8;
// Ders kartının CSS minimum yüksekliği ve bunun dakika karşılığı: kısa ders kartı bu kadar yer
// kapladığı için çakışma yerleşimi de onu bu süre kadar uzun sayar (lib/week-grid-layout.ts).
const LESSON_CARD_MIN_HEIGHT_REM = 1.85;
const LESSON_CARD_MIN_MINUTES = Math.ceil((LESSON_CARD_MIN_HEIGHT_REM / GRID_HEIGHT_REM_PER_HOUR) * 60);
const WEEK_DAYS_TR = ["Pazartesi", "Salı", "Çarşamba", "Perşembe", "Cuma", "Cumartesi", "Pazar"];
const DAY_KEYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const ALL_INSTRUMENT_FILTERS = ["Hepsi", "Piyano", "Gitar", "Keman", "Bateri", "Resim"] as const;
type InstrumentFilter = (typeof ALL_INSTRUMENT_FILTERS)[number];
type QuickAddSlot = { date: string; day: string; time: string };
type PendingMove = { lesson: CalendarLesson; newStart: Date; newEnd: Date };

const DATE_SESSION_OPTIONS = {
  encode: (value: Date) => value.toISOString(),
  decode: (value: string) => {
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) throw new Error("Invalid stored calendar date");
    return startOfWeek(parsed);
  },
};

// Haftanın Pazartesi'sini bulur - takvim her zaman Pazartesi'den başlar.
function startOfWeek(date: Date): Date {
  const d = new Date(date);
  const day = d.getDay();
  const diff = (day === 0 ? -6 : 1) - day;
  d.setDate(d.getDate() + diff);
  d.setHours(0, 0, 0, 0);
  return d;
}

function addDays(date: Date, days: number) {
  const result = new Date(date);
  result.setDate(result.getDate() + days);
  return result;
}

function formatTime(date: Date) {
  return date.toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });
}

function dateInputValue(date: Date) {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function timeInputValue(date: Date) {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function dateTimeFromInputs(dateValue: string, timeValue: string) {
  const [year, month, day] = dateValue.split("-").map(Number);
  const [hours, minutes] = timeValue.split(":").map(Number);
  return new Date(year, month - 1, day, hours, minutes, 0, 0);
}

function formatWeekRange(firstDay: Date, lastDay: Date) {
  const firstMonth = firstDay.toLocaleDateString("tr-TR", { month: "long" });
  const lastMonth = lastDay.toLocaleDateString("tr-TR", { month: "long" });
  const year = lastDay.getFullYear();
  return firstMonth === lastMonth
    ? `${firstDay.getDate()}–${lastDay.getDate()} ${lastMonth} ${year}`
    : `${firstDay.getDate()} ${firstMonth}–${lastDay.getDate()} ${lastMonth} ${year}`;
}

function lessonDurationMinutes(lesson: CalendarLesson) {
  return Math.max(0, (new Date(lesson.endAt).getTime() - new Date(lesson.startAt).getTime()) / 60000);
}

function formatLessonTotal(minutes: number) {
  const hours = minutes / 60;
  return `${new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 1 }).format(hours)} saat`;
}

// Enstrüman filtresi: yer varsa yan yana düğmeler, sığmıyorsa aynı seçenekleri taşıyan açılır
// menü (kullanıcı isteği: "sığmıyorsa combobox yap"). Karar CSS kırılma noktasına göre değil
// GERÇEK genişliğe göre verilir - kenar çubuğu açık/kapalıyken ve enstrüman sayısı değiştikçe
// sığma durumu değişiyor. Düğmelerin doğal genişliği görünmez bir ölçüm satırından okunur.
function InstrumentFilterPicker<T extends string>({ filters, value, onChange }: { filters: readonly T[]; value: T; onChange: (value: T) => void }) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const [fits, setFits] = useState(true);

  useEffect(() => {
    const wrapper = wrapperRef.current;
    const measure = measureRef.current;
    if (!wrapper || !measure) return;
    const update = () => setFits(measure.scrollWidth <= wrapper.clientWidth + 1);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(wrapper);
    observer.observe(measure);
    return () => observer.disconnect();
  }, [filters]);

  const chipClass = (active: boolean) => `pressable min-h-11 shrink-0 rounded-xl border px-3 xl:min-h-9 text-xs font-bold xl:px-2.5 ${active ? "border-[var(--brand)] bg-[var(--brand)] text-white shadow-[0_5px_12px_rgba(217,102,42,.2)]" : "border-[var(--line)] bg-white text-[#5c4d3f] hover:border-[var(--brand)] hover:text-[var(--brand)]"}`;

  return (
    <div ref={wrapperRef} className="relative min-w-0 flex-1">
      <div ref={measureRef} aria-hidden="true" className="pointer-events-none invisible absolute left-0 top-0 flex w-max gap-1.5">
        {filters.map((filter) => <span key={filter} className={chipClass(false)}>{filter}</span>)}
      </div>
      {fits ? (
        <div className="flex gap-1.5" role="group" aria-label="Enstrümana göre filtrele">
          {filters.map((filter) => (
            <button key={filter} type="button" onClick={() => onChange(filter)} aria-pressed={value === filter} className={chipClass(value === filter)}>
              {filter}
            </button>
          ))}
        </div>
      ) : (
        <label className="block">
          <span className="sr-only">Enstrümana göre filtrele</span>
          <select value={value} onChange={(event) => onChange(event.target.value as T)} className={`field bg-white text-xs font-bold xl:min-h-9 xl:py-1 ${value !== filters[0] ? "border-[var(--brand)] text-[var(--brand-strong)]" : ""}`}>
            {filters.map((filter) => <option key={filter} value={filter}>{filter === filters[0] ? `Enstrüman: ${filter}` : filter}</option>)}
          </select>
        </label>
      )}
    </div>
  );
}

function isLessonActive(lesson: CalendarLesson, now: Date) {
  return (lesson.status === "Normal" || lesson.status === "Makeup")
    && new Date(lesson.startAt).getTime() <= now.getTime()
    && now.getTime() < new Date(lesson.endAt).getTime();
}

// Yan yana bölünmüş dar kart için: "Zeynep Azra Yıldız" -> "Zeynep Y.". Tam ad kesilip
// "Zeyn…" olunca kim olduğu okunmuyordu.
function shortStudentName(name: string) {
  const parts = name.split(" ").filter(Boolean);
  if (parts.length < 2) return name;
  return `${parts[0]} ${parts[parts.length - 1]!.charAt(0).toLocaleUpperCase("tr-TR")}.`;
}

function studentInitials(name: string) {
  return name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part.charAt(0).toLocaleUpperCase("tr-TR"))
    .join("");
}

// Gece yarısından itibaren dakika -> "HH:MM". Sürükleme sırasında bırakılacak saat aralığını
// göstermek için (docs/14-ui-design-prompt.md sonrası kullanıcı geri bildirimi: "hangi saat
// aralığına bıraktığımı göremiyorum").
function formatMinutesOfDay(totalMinutes: number) {
  const hours = Math.floor(totalMinutes / 60) % 24;
  const minutes = totalMinutes % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

// Ui Modal'ını kullanmayan özel diyaloglar (ders detayı, taşıma kararı) için aynı temel
// davranış: arka plan kaydırması kilitlenir, Escape kapatır, açılışta odak diyaloğa taşınır ve
// kapanınca önceki öğeye döner. onClose her render'da yeni fonksiyon olabildiği için ref'te
// tutulur; effect yalnızca açılış/kapanışta çalışır.
function useDialogBehavior(onClose: () => void, initialFocusRef: RefObject<HTMLElement | null>) {
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);
  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    initialFocusRef.current?.focus();
    const { overflow } = document.body.style;
    document.body.style.overflow = "hidden";
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onCloseRef.current();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = overflow;
      previouslyFocused?.focus();
    };
  }, [initialFocusRef]);
}

// Grup dersi (Resim gibi): sunucu ders satırını öğrenci başına üretir. Takvimde aynı grubun
// aynı saatteki satırları tek bir sınıf kaydına toplanır - altı öğrenci altı yan yana kart
// olarak sütunu bölmesin ve diğer kursların dersleriyle "çakışan dersler" kartına karışmasın.
type DisplayLesson = CalendarLesson & { groupMembers?: CalendarLesson[] };

function collapseGroupLessons(lessons: CalendarLesson[]): DisplayLesson[] {
  const result: DisplayLesson[] = [];
  const classes = new Map<string, DisplayLesson>();
  for (const lesson of lessons) {
    if (!lesson.lessonGroupId) {
      result.push(lesson);
      continue;
    }
    const key = `${lesson.lessonGroupId}|${new Date(lesson.startAt).getTime()}`;
    const existing = classes.get(key);
    if (existing) {
      existing.groupMembers!.push(lesson);
      if (new Date(lesson.endAt) > new Date(existing.endAt)) existing.endAt = lesson.endAt;
      continue;
    }
    const entry: DisplayLesson = { ...lesson, id: `group-${key}`, studentName: lesson.lessonGroupName ?? "Grup dersi", groupMembers: [lesson] };
    classes.set(key, entry);
    result.push(entry);
  }
  for (const entry of classes.values()) entry.groupMembers!.sort((a, b) => a.studentName.localeCompare(b.studentName, "tr-TR"));
  return result;
}

function groupHeadcount(lesson: DisplayLesson) {
  if (!lesson.groupMembers) return null;
  return `${lesson.groupMembers.length}${lesson.lessonGroupCapacity ? `/${lesson.lessonGroupCapacity}` : ""} öğrenci`;
}

function isShownOnCalendar(lesson: CalendarLesson) {
  return lesson.status !== "Rescheduled" && lesson.status !== "Cancelled";
}

function matchesFilters(lesson: CalendarLesson, instrument: InstrumentFilter, teacherId: string, studentId: string) {
  return (instrument === "Hepsi" || lesson.instrumentName.toLocaleLowerCase("tr-TR") === instrument.toLocaleLowerCase("tr-TR"))
    && (teacherId === "all" || lesson.teacherId === teacherId)
    && (studentId === "all" || lesson.studentId === studentId);
}

// useSearchParams App Router'da bir Suspense sınırı ister (bkz. progress/page.tsx).
export default function CalendarPage() {
  return (
    <Suspense>
      <CalendarPageContent />
    </Suspense>
  );
}

function CalendarPageContent() {
  const { data: me } = useMe();
  const router = useRouter();
  // Bildirimden gelen ders (?lesson=<id>): ders penceresi doğrudan açılır, kapanınca takvim o
  // dersin haftasına geçer. Eskiden her ders bildirimi genel takvime gidiyordu ve ilgili dersi
  // haftalar arasında aramak gerekiyordu (issue #16 kapsam dışı notu).
  const linkedLessonId = useSearchParams().get("lesson");
  const { data: linkedLesson, isError: linkedLessonMissing } = useLesson(linkedLessonId);
  const isAdmin = me?.role === "Admin";
  // Öğretmen kendi ders programını girer (docs/10-decisions.md K2): seri açma ve boş slota
  // çift tıklama ona da açık. Kendi dersini tek seferlik ya da seri olarak taşıyabilir ve
  // telafi hakkıyla iptal edebilir; kendi öğrencisinin tek derslik telafisini de uygun bir
  // ortak boşluğa yerleştirebilir. Sunucu öğretmeni kendi teacherId/student kaydıyla sınırlar.
  const canSchedule = isAdmin || me?.role === "Teacher";
  const [weekStart, setWeekStart] = useSessionState("abdera:calendar:week", () => startOfWeek(new Date()), DATE_SESSION_OPTIONS);
  const [now, setNow] = useState(() => new Date());
  const [timelineRange] = useState(() => {
    const from = new Date();
    from.setHours(0, 0, 0, 0);
    return { from, to: addDays(from, 14) };
  });
  const [showSeriesForm, setShowSeriesForm] = useState(false);
  const [quickAddSlot, setQuickAddSlot] = useState<QuickAddSlot | null>(null);
  const [showMakeupScheduler, setShowMakeupScheduler] = useState(false);
  const [showCancelledLessons, setShowCancelledLessons] = useState(false);
  const [makeupContext, setMakeupContext] = useState<MakeupSchedulerContext | null>(null);
  // Ders serisi ve telafi yerleştirme sonuçları pencere kapandığı anda kaybolmasın diye
  // sayfa seviyesinde tutulur; ızgaranın kendi toast'ı (WeeklyGrid) yalnızca sürükle-bırak
  // ve ders düzenleme için, oraya buradan erişilemiyor.
  const [notice, setNotice] = useState<string | null>(null);

  function announce(text: string) {
    setNotice(text);
    window.setTimeout(() => setNotice((current) => (current === text ? null : current)), 5000);
  }

  function planMakeup(lesson: CalendarLesson) {
    setMakeupContext({
      studentId: lesson.studentId,
      studentName: lesson.studentName,
      teacherId: lesson.teacherId,
      teacherName: lesson.teacherName,
      instrumentId: lesson.instrumentId,
      instrumentName: lesson.instrumentName,
      sourceLessonId: lesson.id,
      sourceLessonStartAt: lesson.startAt,
      durationMinutes: lessonDurationMinutes(lesson),
    });
    setShowMakeupScheduler(true);
    setShowSeriesForm(false);
    setQuickAddSlot(null);
  }

  function closeLinkedLesson(lesson?: CalendarLesson) {
    if (lesson) setWeekStart(startOfWeek(new Date(lesson.startAt)));
    router.replace("/dashboard/calendar", { scroll: false });
  }
  const [instrumentFilter, setInstrumentFilter] = useSessionState<InstrumentFilter>("abdera:calendar:instrument", "Hepsi");
  const [teacherFilter, setTeacherFilter] = useSessionState("abdera:calendar:teacher", "all");
  const [studentFilter, setStudentFilter] = useSessionState("abdera:calendar:student", "all");
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);

  const weekEnd = useMemo(() => addDays(weekStart, 7), [weekStart]);
  const { data: teachers } = useTeachers();
  const { data: students } = useStudents();
  const { data: instruments } = useInstruments();
  // "Öğretmen sadece kendi branşını görebilir": Teacher oturumunda enstrüman filtresi
  // /api/auth/me'nin döndürdüğü kendi TeacherInstruments'ı ile sınırlanır - dört sabit
  // butonun tamamı değil. Admin'de kısıtlama yok (null = sınırsız).
  const myInstrumentNames = useMemo(() => {
    if (isAdmin || !me) return null;
    const ids = new Set(me.instrumentIds);
    return new Set((instruments ?? []).filter((instrument) => ids.has(instrument.id)).map((instrument) => instrument.name));
  }, [isAdmin, me, instruments]);
  const instrumentFilters = useMemo(
    () => (myInstrumentNames
      ? (["Hepsi", ...ALL_INSTRUMENT_FILTERS.filter((filter) => filter !== "Hepsi" && myInstrumentNames.has(filter))] as InstrumentFilter[])
      : [...ALL_INSTRUMENT_FILTERS]),
    [myInstrumentNames],
  );
  const { data: rawLessons, isLoading, isError, isFetching, refetch } = useCalendar(weekStart.toISOString(), weekEnd.toISOString());
  const { data: rawTimelineLessons, isLoading: timelineLoading, isError: timelineError, isFetching: timelineFetching, refetch: refetchTimeline } = useCalendar(timelineRange.from.toISOString(), timelineRange.to.toISOString());
  // Bir ders ertelendiğinde backend eski kaydı SİLMEZ, `Rescheduled` durumuna çevirip yeni saat
  // için ayrı bir satır açar (denetim izi - CLAUDE.md). Eski kaydı ızgarada göstermek aynı dersin
  // iki yerde birden görünmesine yol açıyordu - değişiklik geçmişi `/dashboard/change-requests`'te
  // zaten var, canlı takvimde tekrar göstermeye gerek yok.
  // İptal edilen ders de ızgarada gösterilmez: üstü çizili kart boş saati dolu gösteriyordu.
  // Kayıt silinmez (denetim izi); telafisi araç çubuğundaki "Telafi planla" ile kurulur, ders
  // yine de yapılacaksa başlıktaki "n iptal" listesinden geri konur (cancelledLessons).
  const lessons = useMemo(() => (rawLessons ?? []).filter(isShownOnCalendar), [rawLessons]);
  const timelineLessons = useMemo(() => (rawTimelineLessons ?? []).filter(isShownOnCalendar), [rawTimelineLessons]);
  const visibleLessons = useMemo(() => lessons.filter((lesson) => matchesFilters(lesson, instrumentFilter, teacherFilter, studentFilter)), [instrumentFilter, lessons, studentFilter, teacherFilter]);
  const visibleTimelineLessons = useMemo(() => timelineLessons.filter((lesson) => matchesFilters(lesson, instrumentFilter, teacherFilter, studentFilter)), [instrumentFilter, studentFilter, teacherFilter, timelineLessons]);
  const cancelledLessons = useMemo(() => (rawLessons ?? [])
    .filter((lesson) => lesson.status === "Cancelled" && matchesFilters(lesson, instrumentFilter, teacherFilter, studentFilter))
    .sort((a, b) => a.startAt.localeCompare(b.startAt)), [instrumentFilter, rawLessons, studentFilter, teacherFilter]);
  const displayLessons = useMemo(() => collapseGroupLessons(visibleLessons), [visibleLessons]);
  const displayTimelineLessons = useMemo(() => collapseGroupLessons(visibleTimelineLessons), [visibleTimelineLessons]);
  const weekDays = useMemo(() => Array.from({ length: 7 }, (_, index) => addDays(weekStart, index)), [weekStart]);
  const isCurrentWeek = startOfWeek(now).getTime() === weekStart.getTime();
  const colors = useMemo(() => buildInstrumentColorMap([...lessons, ...timelineLessons].map((lesson) => lesson.instrumentName)), [lessons, timelineLessons]);
  const legendInstruments = useMemo(
    () => [...new Set(visibleLessons.map((lesson) => lesson.instrumentName))].sort((a, b) => a.localeCompare(b, "tr-TR")),
    [visibleLessons],
  );
  const hourWindow = useMemo(() => computeHourWindow(visibleLessons), [visibleLessons]);
  // Grup dersi bir ders sayılır (öğretmenin bir saati), öğrenci sayısı kadar değil.
  const totalMinutes = useMemo(() => displayLessons.reduce((total, lesson) => total + lessonDurationMinutes(lesson), 0), [displayLessons]);
  const activeFilterCount = Number(instrumentFilter !== "Hepsi")
    + Number(isAdmin && teacherFilter !== "all")
    + Number(isAdmin && studentFilter !== "all");

  function clearFilters() {
    setInstrumentFilter("Hepsi");
    setTeacherFilter("all");
    setStudentFilter("all");
  }

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <div className="space-y-3">
      <header>
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <h1 className="font-serif text-[1.45rem] font-bold tracking-[-0.01em] sm:text-[1.7rem]">Ders Programı</h1>
          <p className="text-xs font-semibold text-[var(--muted)]">{displayLessons.length} ders · {formatLessonTotal(totalMinutes)}</p>
          {canSchedule && cancelledLessons.length > 0 && (
            <button type="button" onClick={() => setShowCancelledLessons(true)} className="pressable -my-2 inline-flex min-h-11 items-center text-xs font-bold text-[var(--danger-strong)] underline underline-offset-4" aria-label={`Bu haftanın iptal edilen dersleri (${cancelledLessons.length})`}>{cancelledLessons.length} iptal</button>
          )}
          {/* Renk açıklaması: dar kartlarda enstrüman adı yazılamadığı için hangi rengin hangi
              ders olduğu burada okunur. Yalnızca bu haftanın görünen enstrümanları listelenir. */}
          {legendInstruments.length > 0 && (
            <ul className="flex flex-wrap items-center gap-x-3 gap-y-1 sm:ml-auto" aria-label="Enstrüman renkleri">
              {legendInstruments.map((name) => {
                const tone = colors.get(name) ?? INSTRUMENT_TONES[0];
                return (
                  <li key={name} className="flex items-center gap-1.5 text-xs font-bold" style={{ color: tone.text }}>
                    <span className="grid h-5 w-5 place-items-center rounded-[.3rem] border-l-[3px]" style={{ background: tone.bg, borderLeftColor: tone.border }} aria-hidden="true">
                      <Icon name={instrumentBadgeStyle(name).icon} className="h-3.5 w-3.5" style={{ color: tone.border }} />
                    </span>
                    {name}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </header>

      {notice && <Notice onDismiss={() => setNotice(null)}>{notice}</Notice>}
      {linkedLessonId && linkedLessonMissing && (
        <Notice onDismiss={() => closeLinkedLesson()}>Bildirimdeki ders bulunamadı; silinmiş ya da artık sana atanmamış olabilir.</Notice>
      )}
      {linkedLesson && (
        <LessonDetailsDialog
          lesson={linkedLesson}
          isAdmin={isAdmin}
          canManage={!!canSchedule}
          now={now}
          onUpdated={(message) => announce(message ?? "Ders ayrıntıları güncellendi.")}
          onPlanMakeup={(lesson) => { closeLinkedLesson(lesson); planMakeup(lesson); }}
          onClose={() => closeLinkedLesson(linkedLesson)}
        />
      )}

      {canSchedule && (
        <Modal open={showSeriesForm && !quickAddSlot} title="Yeni ders" description={isAdmin ? "Öğrenciyi seç; sistem öğretmen ve öğrenci takvimini birlikte tarasın." : "Öğrenciyi ve ders gününü seç."} onClose={() => setShowSeriesForm(false)}>
          <CreateSeriesForm
            key="manual"
            onCreated={(summary) => { setShowSeriesForm(false); setQuickAddSlot(null); announce(summary); }}
            onCancel={() => setShowSeriesForm(false)}
          />
        </Modal>
      )}

      {canSchedule && quickAddSlot && (
        <QuickAddLessonPopover
          slot={quickAddSlot}
          onCreated={announce}
          onClose={() => { setQuickAddSlot(null); setShowSeriesForm(false); }}
        />
      )}

      {canSchedule && (
        <Modal
          open={showMakeupScheduler}
          title={makeupContext ? `${makeupContext.studentName} için telafi dersi` : "Telafi planla"}
          description={makeupContext ? "Bu işlem yalnızca tek bir telafi dersi oluşturur; haftalık seri açılmaz." : "Öğretmen ve öğrenci programındaki ortak boşlukları tek tıkla kullan."}
          onClose={() => { setShowMakeupScheduler(false); setMakeupContext(null); }}
        >
          <MakeupScheduler
            context={makeupContext ?? undefined}
            isAdmin={isAdmin}
            onPlaced={(summary) => { setShowMakeupScheduler(false); setMakeupContext(null); announce(summary); }}
            onCancel={() => { setShowMakeupScheduler(false); setMakeupContext(null); }}
          />
        </Modal>
      )}

      {canSchedule && (
        <Modal open={showCancelledLessons} title="İptal edilen dersler" description={`${formatWeekRange(weekStart, addDays(weekEnd, -1))} · Öğrenci yine de gelecekse dersi programa geri koy.`} onClose={() => setShowCancelledLessons(false)}>
          <CancelledLessonsList
            lessons={cancelledLessons}
            canManage={!!canSchedule}
            isAdmin={isAdmin}
            now={now}
            onRestored={(message) => { setShowCancelledLessons(false); announce(message); }}
          />
        </Modal>
      )}

      {canSchedule && (
        <p className="hidden items-center gap-1.5 text-[.75rem] text-[var(--muted)] xl:flex">
          <Icon name="swap" className="h-3.5 w-3.5" /> İpucu: boş bir alana çift tıklayarak o gün ve saati hazır gelen yeni ders formunu açabilir, ders kartını sürükleyerek tek dersi veya tüm programı taşıyabilirsin.
        </p>
      )}

      {/* xl'de tek satır varsayılıyordu; kenar çubuğu açıkken 1280px ekranda içerik alanı
          ~1000px kalıyor ve "Yeni ders" düğmesi sağdan taşıp kesiliyordu (Safari'de bildirildi,
          Chrome'da da aynı). Sığmadığında kontroller ikinci satıra sarılır. */}
      <div className="app-card flex flex-col gap-3 p-3 sm:px-4 xl:flex-row xl:flex-wrap xl:items-center xl:gap-2">
        <div className="flex items-center justify-between gap-2 md:hidden">
          <button
            type="button"
            onClick={() => setMobileFiltersOpen((open) => !open)}
            aria-expanded={mobileFiltersOpen}
            aria-controls="calendar-filters"
            className="pressable flex min-h-11 flex-1 items-center justify-between rounded-xl border border-[var(--line)] bg-white px-3 text-xs font-bold"
          >
            <span className="flex items-center gap-2"><Icon name="filter" className="h-4 w-4 text-[var(--brand)]" />Filtreler</span>
            <span className="flex items-center gap-2 text-[var(--muted)]">
              {activeFilterCount > 0 && <span className="rounded-full bg-[var(--brand)] px-2 py-0.5 text-[.75rem] text-white">{activeFilterCount}</span>}
              {mobileFiltersOpen ? "Gizle" : "Göster"}
            </span>
          </button>
          {activeFilterCount > 0 && <button type="button" onClick={clearFilters} className="pressable min-h-11 rounded-xl px-3 text-xs font-bold text-[var(--brand-strong)]">Temizle</button>}
        </div>
        <div id="calendar-filters" className={`${mobileFiltersOpen ? "flex" : "hidden"} min-w-0 flex-1 flex-wrap items-center gap-2 rounded-xl bg-[var(--surface-muted)] p-2 md:flex md:bg-transparent md:p-0 xl:basis-[26rem] xl:flex-nowrap xl:gap-1.5`}>
          {/* Öğrenci/öğretmen filtreleri yalnızca Admin'e görünür: bir öğretmen zaten yalnızca
              kendi derslerini görüyor (backend Calendar.cs bunu zorluyor), "tüm öğretmenler"
              arasından seçim yapabilecekmiş gibi bir kontrol sunmak yanıltıcı ve kullanıcı
              isteği üzerine kaldırıldı ("öğretmen diğer öğretmenlerin derslerini görmemeli"). */}
          {isAdmin && <>
            <label className="relative w-full shrink-0 md:w-48 xl:w-[8.25rem] 2xl:w-48"><span className="sr-only">Öğrenciye göre filtrele</span><Icon name="students" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--brand)]" /><select value={studentFilter} onChange={(event) => setStudentFilter(event.target.value)} className="field bg-white pl-9 pr-7 text-xs font-bold xl:min-h-9 xl:py-1"><option value="all">Öğrenci</option>{students?.filter((student) => student.status === "Active").map((student) => <option key={student.id} value={student.id}>{student.firstName} {student.lastName}</option>)}</select></label>
            <label className="relative w-full shrink-0 md:w-48 xl:w-36 2xl:w-48"><span className="sr-only">Öğretmene göre filtrele</span><Icon name="teachers" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--brand)]" /><select value={teacherFilter} onChange={(event) => setTeacherFilter(event.target.value)} className="field bg-white pl-9 pr-7 text-xs font-bold xl:min-h-9 xl:py-1"><option value="all">Öğretmen</option>{teachers?.filter((teacher) => teacher.status === "Active").map((teacher) => <option key={teacher.id} value={teacher.id}>{teacher.firstName} {teacher.lastName}</option>)}</select></label>
            <div className="h-6 w-px bg-[var(--line)] max-sm:hidden" aria-hidden="true" />
          </>}
          {/* Enstrüman filtresi de aynı kuralı izler: Teacher oturumunda yalnızca kendi
              branşları listelenir (myInstrumentNames/instrumentFilters, yukarıda). */}
          <InstrumentFilterPicker filters={instrumentFilters} value={instrumentFilter} onChange={setInstrumentFilter} />
        </div>
        {/* Mobilde iki düzenli satır: hafta gezinmesi + aralık, altında iki eşit eylem düğmesi.
            Sağa yaslı serbest sarılmada düğmeler telefonda dağınık iki satıra düşüyordu. */}
        <div className="flex w-full flex-wrap items-center gap-1.5 border-t border-[var(--line)] pt-3 md:justify-end md:border-t-0 md:pt-0 xl:ml-auto xl:w-auto xl:shrink-0 xl:flex-nowrap" aria-label="Takvim kontrolleri">
          <div className="flex shrink-0 items-center gap-1.5 rounded-[.9rem] bg-[var(--surface-muted)] p-1" aria-label="Hafta değiştir">
            <button type="button" onClick={() => setWeekStart((d) => addDays(d, -7))} className="icon-btn icon-btn-quiet" aria-label="Önceki hafta"><Icon name="arrow-left" className="h-4 w-4" /></button>
            <button type="button" onClick={() => setWeekStart((d) => addDays(d, 7))} className="icon-btn icon-btn-quiet" aria-label="Sonraki hafta"><Icon name="arrow-right" className="h-4 w-4" /></button>
          </div>
          <button type="button" onClick={() => setWeekStart(startOfWeek(new Date()))} disabled={isCurrentWeek} aria-pressed={isCurrentWeek} className="btn btn-quiet px-3 text-[.75rem] font-semibold disabled:cursor-default disabled:bg-[var(--brand-soft)] disabled:text-[var(--brand-strong)] disabled:opacity-70">Bugün</button>
          <span aria-live="polite" className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-[var(--surface-muted)] px-2 max-md:flex-1 text-[.75rem] font-bold tabular-nums text-[#5c4d3f] 2xl:px-3 2xl:text-xs">
            <Icon name="calendar" className="hidden h-4 w-4 text-[var(--brand)] 2xl:block" />
            {formatWeekRange(weekStart, addDays(weekEnd, -1))}
          </span>
          {canSchedule && (
            <>
              <span className="mx-1 hidden h-6 w-px bg-[var(--line)] sm:block" aria-hidden="true" />
              {/* Öğretmene de açık: iptal edilen ders kartı artık ızgarada olmadığı için kartın
                  üstündeki "Telafi dersi ekle" girişine ulaşılamıyor; sonradan telafi planlamanın
                  tek yolu bu düğme. Sunucu öğretmeni zaten kendi öğrencileriyle sınırlar. */}
              <div className="flex w-full gap-1.5 md:w-auto">
                <button type="button" onClick={() => { setMakeupContext(null); setShowMakeupScheduler(true); setShowSeriesForm(false); setQuickAddSlot(null); }} className="btn btn-quiet shrink-0 px-2.5 text-[.75rem] font-bold text-[var(--foreground)] max-md:flex-1 2xl:px-4 2xl:text-xs">Telafi planla</button>
                <button type="button" onClick={() => { setShowSeriesForm(true); setShowMakeupScheduler(false); setMakeupContext(null); setQuickAddSlot(null); }} className="btn btn-primary shrink-0 px-2.5 text-[.75rem] font-bold max-md:flex-1 2xl:px-4 2xl:text-xs"><Icon name="plus" className="hidden h-4 w-4 2xl:block" />Yeni ders</button>
              </div>
            </>
          )}
        </div>
      </div>

      {isError ? (
        <div className="app-card grid min-h-64 place-items-center p-8 text-center"><div><p className="text-sm font-bold">Ders programı yüklenemedi</p><p className="text-meta mt-1">Bağlantıyı kontrol edip yeniden deneyebilirsin.</p><button type="button" onClick={() => void refetch()} disabled={isFetching} className="btn btn-quiet mt-3 disabled:opacity-50">{isFetching ? "Yükleniyor…" : "Tekrar dene"}</button></div></div>
      ) : (
        <div className="grid items-start gap-3 2xl:grid-cols-[minmax(0,1fr)_17.5rem]">
          <WeeklyGrid
            weekDays={weekDays}
            lessons={displayLessons}
            loading={isLoading}
            colors={colors}
            isAdmin={isAdmin}
            canSchedule={!!canSchedule}
            hourWindow={hourWindow}
            now={now}
            onDoubleClickSlot={(slot) => { setQuickAddSlot(slot); setShowMakeupScheduler(false); setMakeupContext(null); setShowSeriesForm(false); }}
            onPlanMakeup={planMakeup}
          />
          <UpcomingLessonsRail lessons={displayTimelineLessons} colors={colors} now={now} loading={timelineLoading} error={timelineError} retrying={timelineFetching} onRetry={() => void refetchTimeline()} onOpenWeek={() => setWeekStart(startOfWeek(new Date()))} />
        </div>
      )}
    </div>
  );
}

function WeeklyGrid({
  weekDays,
  lessons,
  loading,
  colors,
  isAdmin,
  canSchedule,
  hourWindow,
  now,
  onDoubleClickSlot,
  onPlanMakeup,
}: {
  weekDays: Date[];
  lessons: DisplayLesson[];
  loading: boolean;
  colors: Map<string, InstrumentTone>;
  isAdmin: boolean;
  canSchedule: boolean;
  hourWindow: HourWindow;
  now: Date;
  onDoubleClickSlot: (slot: QuickAddSlot) => void;
  onPlanMakeup: (lesson: CalendarLesson) => void;
}) {
  const windowMinutes = (hourWindow.endHour - hourWindow.startHour) * 60;
  const reschedule = useRescheduleLesson();
  const updateLesson = useUpdateLesson();
  const draggingRef = useRef<CalendarLesson | null>(null);
  const transparentDragImageRef = useRef<HTMLCanvasElement | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragPreview, setDragPreview] = useState<{ x: number; y: number; lesson: CalendarLesson; label: string } | null>(null);
  const [movingId, setMovingId] = useState<string | null>(null);
  const [hoverSlot, setHoverSlot] = useState<{ day: string; minutes: number; label: string; heightPercent: number } | null>(null);
  const [toast, setToast] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [openLesson, setOpenLesson] = useState<CalendarLesson | null>(null);
  const [openClass, setOpenClass] = useState<DisplayLesson | null>(null);
  const openEntry = (lesson: DisplayLesson) => (lesson.groupMembers ? setOpenClass(lesson) : setOpenLesson(lesson));
  const [pendingMove, setPendingMove] = useState<PendingMove | null>(null);
  // Taşıma hatası pencerenin İÇİNDE gösterilir: toast pencerenin arka planında kalıyordu ve
  // kullanıcı işlemin neden olmadığını göremiyordu (pencere açık, hiçbir şey değişmiyor).
  const [moveScope, setMoveScope] = useState<"single" | "series" | null>(null);
  const [moveError, setMoveError] = useState<string | null>(null);
  const rescheduleSeries = useRescheduleLessonSeries(pendingMove?.lesson.studentId ?? "");

  function showToast(tone: "success" | "error", text: string) {
    setToast({ tone, text });
    window.setTimeout(() => setToast((current) => (current?.text === text ? null : current)), 4000);
  }

  function handleDragStart(event: DragEvent<HTMLElement>, lesson: CalendarLesson) {
    draggingRef.current = lesson;
    setDraggingId(lesson.id);
    event.dataTransfer.effectAllowed = "move";
    // Firefox sürüklemeyi başlatmak için setData çağrısı ister; içerik başka bir yerde okunmuyor.
    event.dataTransfer.setData("text/plain", lesson.id);
    // Tarayıcının sabit kalan yerel hayalet görüntüsü yerine hedef saati anlık güncellenebilen
    // React önizlemesi kullanılır. 1x1 şeffaf tuval yalnızca yerel hayaleti gizler.
    const transparentImage = document.createElement("canvas");
    transparentImage.width = 1;
    transparentImage.height = 1;
    transparentImage.style.position = "fixed";
    transparentImage.style.left = "-2px";
    transparentImage.style.top = "-2px";
    document.body.appendChild(transparentImage);
    transparentDragImageRef.current = transparentImage;
    event.dataTransfer.setDragImage(transparentImage, 0, 0);
    setDragPreview({
      x: event.clientX,
      y: event.clientY,
      lesson,
      label: `${formatTime(new Date(lesson.startAt))}–${formatTime(new Date(lesson.endAt))}`,
    });
  }

  function handleDragEnd() {
    transparentDragImageRef.current?.remove();
    transparentDragImageRef.current = null;
    draggingRef.current = null;
    setDraggingId(null);
    setHoverSlot(null);
    setDragPreview(null);
  }

  function minutesFromEvent(event: DragEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height));
    return Math.round((ratio * windowMinutes) / 15) * 15;
  }

  function handleDoubleClick(event: MouseEvent<HTMLDivElement>, day: Date) {
    if (!canSchedule) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height));
    const minutes = Math.round((ratio * windowMinutes) / 15) * 15;
    const start = new Date(day);
    start.setHours(0, 0, 0, 0);
    start.setMinutes(hourWindow.startHour * 60 + minutes);
    if (start.getTime() < now.getTime()) {
      showToast("error", "Geçmiş bir tarih veya saate ders eklenemez.");
      return;
    }
    onDoubleClickSlot({
      date: dateInputValue(start),
      day: DAY_KEYS[start.getDay()]!,
      time: formatMinutesOfDay(start.getHours() * 60 + start.getMinutes()),
    });
  }

  function handleDragOver(event: DragEvent<HTMLDivElement>, day: Date) {
    if (!draggingRef.current) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    const minutes = minutesFromEvent(event);
    const lesson = draggingRef.current;
    const durationMinutes = Math.max(15, (new Date(lesson.endAt).getTime() - new Date(lesson.startAt).getTime()) / 60000);
    const startOfDayMinutes = hourWindow.startHour * 60 + minutes;
    setHoverSlot({
      day: day.toDateString(),
      minutes,
      label: `${formatMinutesOfDay(startOfDayMinutes)}–${formatMinutesOfDay(startOfDayMinutes + durationMinutes)}`,
      heightPercent: Math.min(100, (durationMinutes / windowMinutes) * 100),
    });
    setDragPreview({
      x: event.clientX,
      y: event.clientY,
      lesson,
      label: `${formatMinutesOfDay(startOfDayMinutes)}–${formatMinutesOfDay(startOfDayMinutes + durationMinutes)}`,
    });
  }

  function handleDrop(event: DragEvent<HTMLDivElement>, day: Date) {
    event.preventDefault();
    const lesson = draggingRef.current;
    transparentDragImageRef.current?.remove();
    transparentDragImageRef.current = null;
    draggingRef.current = null;
    setDraggingId(null);
    setHoverSlot(null);
    setDragPreview(null);
    if (!lesson) return;

    const minutes = minutesFromEvent(event);
    const newStart = new Date(day);
    newStart.setHours(0, 0, 0, 0);
    newStart.setMinutes(hourWindow.startHour * 60 + minutes);
    const durationMs = new Date(lesson.endAt).getTime() - new Date(lesson.startAt).getTime();
    const newEnd = new Date(newStart.getTime() + durationMs);

    if (newStart.getTime() === new Date(lesson.startAt).getTime()) return;
    if (newStart.getTime() < new Date().getTime()) {
      showToast("error", "Geçmiş bir tarihe/saate ders taşınamaz.");
      return;
    }

    setPendingMove({ lesson, newStart, newEnd });
  }

  async function commitPendingMove(scope: "single" | "series") {
    if (!pendingMove) return;
    const { lesson, newStart, newEnd } = pendingMove;
    setMovingId(lesson.id);
    setMoveScope(scope);
    setMoveError(null);
    try {
      if (scope === "series" && lesson.lessonSeriesId) {
        await rescheduleSeries.mutateAsync({
          seriesId: lesson.lessonSeriesId,
          dayOfWeek: DAY_KEYS[newStart.getDay()]!,
          startTime: `${timeInputValue(newStart)}:00`,
          durationMinutes: Math.round((newEnd.getTime() - newStart.getTime()) / 60000),
          effectiveFrom: dateInputValue(new Date(lesson.startAt)),
        });
        showToast("success", `${lesson.studentName} için tüm program ${WEEK_DAYS_TR[(newStart.getDay() + 6) % 7]} ${formatTime(newStart)} olarak güncellendi.`);
      } else if (isAdmin) {
        await reschedule.mutateAsync({ lessonId: lesson.id, proposedStartAt: newStart.toISOString(), proposedEndAt: newEnd.toISOString() });
        showToast("success", `${lesson.studentName} dersi ${WEEK_DAYS_TR[(newStart.getDay() + 6) % 7]} ${formatTime(newStart)} olarak güncellendi.`);
      } else {
        await updateLesson.mutateAsync({
          lessonId: lesson.id,
          studentId: lesson.studentId,
          teacherId: lesson.teacherId,
          startAt: newStart.toISOString(),
          durationMinutes: Math.round((newEnd.getTime() - newStart.getTime()) / 60000),
          status: "Normal",
        });
        showToast("success", `${lesson.studentName} dersi yalnızca bu hafta için ${WEEK_DAYS_TR[(newStart.getDay() + 6) % 7]} ${formatTime(newStart)} saatine taşındı.`);
      }
      setPendingMove(null);
    } catch (err) {
      // Doğrulama hatasında detail yalnızca "Doğrulama hatası." der; asıl neden (ör. öğretmenin
      // uygunluk penceresi dışında) errors alanındadır.
      setMoveError(errorMessage(err, "Ders taşınamadı."));
    } finally {
      setMovingId(null);
      setMoveScope(null);
    }
  }

  function closeMoveDialog() {
    setPendingMove(null);
    setMoveError(null);
  }

  if (loading) {
    return <div className="grid h-[26rem] grid-cols-1 gap-3 xl:grid-cols-7">{Array.from({ length: 7 }, (_, index) => <div key={index} className="skeleton rounded-xl" />)}</div>;
  }

  return (
    <section className="app-card min-w-0 overflow-hidden">
      {toast && (
        // Her ekranda yüzer: masaüstünde kartın tepesine gömülü olduğunda akşam saatine kaydırmış
        // kullanıcı onayı hiç görmüyordu.
        <div role="status" className={`fixed inset-x-4 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-[90] mx-auto flex max-w-lg items-center gap-2 rounded-xl border px-4 py-2.5 text-[.75rem] font-semibold shadow-lg xl:bottom-6 ${toast.tone === "success" ? "border-[color:var(--success-soft)] bg-[var(--success-soft)] text-[var(--success-strong)]" : "border-[color:var(--danger-soft)] bg-[var(--danger-soft)] text-[var(--danger-strong)]"}`}>
          <Icon name={toast.tone === "success" ? "check" : "x"} className="h-3.5 w-3.5 shrink-0" />
          {toast.text}
        </div>
      )}

      {pendingMove && (
        <MoveDecisionDialog
          move={pendingMove}
          pendingScope={moveScope}
          error={moveError}
          onChoose={commitPendingMove}
          onClose={closeMoveDialog}
        />
      )}

      {dragPreview && <FloatingDragPreview preview={dragPreview} tone={colors.get(dragPreview.lesson.instrumentName) ?? INSTRUMENT_TONES[0]} />}

      {/* Masaüstü ızgara görünümü (sürükle-bırak burada aktif) */}
      <div className="hidden overflow-x-auto xl:block">
        <div className="relative grid min-w-[56rem] grid-cols-[3.4rem_repeat(7,minmax(7.5rem,1fr))] grid-rows-[3.9rem_auto]">
          <div className="border-r border-[var(--line)]" />
          {weekDays.map((day, index) => (
            <div key={day.toISOString()} className={`border-r border-[var(--line)] px-2 py-2.5 text-center last:border-r-0 ${day.toDateString() === new Date().toDateString() ? "bg-[var(--today-tint)]" : ""}`}>
              <span className="block text-[.75rem] font-semibold text-[var(--muted)]">{WEEK_DAYS_TR[index]}</span>
              <span className="mt-1 block text-[.75rem] text-[var(--muted)]">{day.getDate()} {day.toLocaleDateString("tr-TR", { month: "short" })}</span>
            </div>
          ))}
          <GridTimeLabels hourWindow={hourWindow} dragging={!!draggingId} />
          {weekDays.map((day) => (
            <GridDayColumn
              key={day.toISOString()}
              day={day}
              lessons={lessons}
              colors={colors}
              isAdmin={isAdmin}
              canManage={canSchedule}
              hourWindow={hourWindow}
              draggingId={draggingId}
              movingId={movingId}
              hoverSlot={hoverSlot?.day === day.toDateString() ? hoverSlot : null}
              onDragStartLesson={handleDragStart}
              onDragEndLesson={handleDragEnd}
              onDragOverColumn={(event) => handleDragOver(event, day)}
              onDropColumn={(event) => handleDrop(event, day)}
              onDoubleClickColumn={(event) => handleDoubleClick(event, day)}
              onOpenLesson={openEntry}
              now={now}
            />
          ))}
          <CurrentTimeLine weekDays={weekDays} hourWindow={hourWindow} now={now} />
        </div>
      </div>

      {/* Tablet/mobil ajanda görünümü - tasarım kuralı: dar ekranda ızgara yerine dikey liste. */}
      <div className="space-y-3 border-t border-[var(--line)] p-3 sm:p-4 xl:hidden">
        {weekDays.map((day, index) => {
          const dayLessons = lessons.filter((lesson) => new Date(lesson.startAt).toDateString() === day.toDateString()).sort((a, b) => a.startAt.localeCompare(b.startAt));
          return (
            <div key={day.toISOString()}>
              <h3 className="mb-2 flex items-center gap-2 text-xs font-bold">
                <span className={`grid h-7 w-7 place-items-center rounded-lg ${day.toDateString() === new Date().toDateString() ? "bg-[var(--brand)] text-white" : "bg-[var(--surface-muted)] text-[var(--muted)]"}`}>{day.getDate()}</span>
                {WEEK_DAYS_TR[index]}
              </h3>
              <div className="space-y-2 sm:pl-9">
                {dayLessons.map((lesson) => <AgendaLessonCard key={lesson.id} lesson={lesson} tone={colors.get(lesson.instrumentName) ?? INSTRUMENT_TONES[0]} showTeacher={isAdmin} active={isLessonActive(lesson, now)} onOpen={() => openEntry(lesson)} />)}
                {!dayLessons.length && <p className="py-2 text-xs text-[var(--muted)]">Planlanmış ders yok.</p>}
              </div>
            </div>
          );
        })}
      </div>
      {openClass?.groupMembers && (
        <LessonGroupDialog
          lessons={openClass.groupMembers}
          title={openClass.lessonGroupName ?? "Grup dersi"}
          subtitle={`${groupHeadcount(openClass)} · ${openClass.instrumentName}${isAdmin ? ` · ${openClass.teacherName}` : ""}`}
          colors={colors}
          isAdmin={isAdmin}
          now={now}
          onOpenLesson={(lesson) => { setOpenClass(null); setOpenLesson(lesson); }}
          onClose={() => setOpenClass(null)}
          onGroupCancelled={canSchedule ? (message) => { setOpenClass(null); showToast("success", message); } : undefined}
        />
      )}
      {openLesson && <LessonDetailsDialog lesson={openLesson} isAdmin={isAdmin} canManage={canSchedule} now={now} onUpdated={(message) => showToast("success", message ?? "Ders ayrıntıları güncellendi.")} onPlanMakeup={(lesson) => { setOpenLesson(null); onPlanMakeup(lesson); }} onClose={() => setOpenLesson(null)} />}
    </section>
  );
}

function FloatingDragPreview({ preview, tone }: { preview: { x: number; y: number; lesson: CalendarLesson; label: string }; tone: InstrumentTone }) {
  return <div aria-hidden="true" className="pointer-events-none fixed z-[70] w-44 -translate-x-1/2 -translate-y-[calc(100%+.8rem)] overflow-hidden rounded-xl border px-3 py-2.5 text-left shadow-[0_16px_40px_rgba(58,42,31,.25)]" style={{ left: preview.x, top: preview.y, background: tone.bg, borderColor: tone.border, color: tone.text }}><span className="block rounded-lg bg-white/85 px-2 py-1 text-center text-xs font-extrabold tabular-nums shadow-sm">{preview.label}</span><span className="mt-2 block truncate text-xs font-bold">{preview.lesson.studentName}</span><span className="mt-0.5 block truncate text-[.75rem] opacity-75">{preview.lesson.instrumentName} · {preview.lesson.teacherName}</span></div>;
}

function MoveDecisionDialog({ move, pendingScope, error, onChoose, onClose }: { move: PendingMove; pendingScope: "single" | "series" | null; error: string | null; onChoose: (scope: "single" | "series") => void; onClose: () => void }) {
  const source = new Date(move.lesson.startAt);
  const hasSeries = Boolean(move.lesson.lessonSeriesId);
  const pending = pendingScope !== null;
  const firstActionRef = useRef<HTMLButtonElement>(null);
  // İşlem sürerken Escape pencereyi kapatmasın - arka plan butonu da aynı nedenle disabled.
  useDialogBehavior(pending ? () => {} : onClose, firstActionRef);
  return (
    <div className="fixed inset-0 z-[80] grid place-items-end p-3 sm:place-items-center sm:p-4" role="dialog" aria-modal="true" aria-label="Dersi taşıma kapsamı">
      <button type="button" onClick={onClose} disabled={pending} aria-label="Taşıma seçimini kapat" className="absolute inset-0 bg-[#2a1c14]/35 backdrop-blur-[2px]" />
      <section className="relative z-10 w-full max-w-md rounded-2xl border border-white/60 bg-[rgba(255,253,249,.96)] p-4 shadow-[0_24px_70px_rgba(52,35,24,.28)] backdrop-blur-2xl">
        <span className="mx-auto mb-3 block h-1 w-10 rounded-full bg-[var(--line)] sm:hidden" aria-hidden="true" />
        <p className="text-micro text-[var(--brand-strong)]">Yeni saat seçildi</p>
        <h2 className="mt-1 font-serif text-xl font-bold">{move.lesson.studentName}</h2>
        <p className="text-meta mt-2 leading-relaxed">
          {source.toLocaleDateString("tr-TR", { weekday: "long", day: "numeric", month: "long" })} {formatTime(source)} → {move.newStart.toLocaleDateString("tr-TR", { weekday: "long", day: "numeric", month: "long" })} {formatTime(move.newStart)}
        </p>
        {error && (
          <p role="alert" className="mt-3 flex items-start gap-2 rounded-xl bg-[var(--danger-soft)] px-3 py-2.5 text-sm font-semibold text-[var(--danger-strong)]">
            <Icon name="x" className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </p>
        )}
        <div className="mt-4 grid gap-2" aria-busy={pending}>
          <button ref={firstActionRef} type="button" onClick={() => onChoose("single")} disabled={pending} className="pressable flex min-h-12 items-center justify-center gap-2 rounded-xl bg-[var(--brand)] px-4 text-sm font-bold text-white disabled:cursor-wait disabled:opacity-60">
            {pendingScope === "single" && <ButtonSpinner />}
            {pendingScope === "single" ? "Ders taşınıyor…" : "Yalnız bu dersi taşı"}
          </button>
          {hasSeries && (
            <button type="button" onClick={() => onChoose("series")} disabled={pending} className="pressable flex min-h-12 items-center justify-center gap-2 rounded-xl border border-[var(--line)] bg-white px-4 text-sm font-bold text-[var(--brand-strong)] disabled:cursor-wait disabled:opacity-60">
              {pendingScope === "series" && <ButtonSpinner />}
              {pendingScope === "series" ? "Program güncelleniyor…" : "Bu ders ve tüm programı güncelle"}
            </button>
          )}
          <button type="button" onClick={onClose} disabled={pending} className="pressable min-h-11 rounded-xl px-4 text-sm font-bold text-[var(--muted)] disabled:opacity-60">Vazgeç</button>
        </div>
      </section>
    </div>
  );
}

function ButtonSpinner() {
  return <span aria-hidden="true" className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent" />;
}

function QuickAddLessonPopover({ slot, onCreated, onClose }: { slot: QuickAddSlot; onCreated: (summary: string) => void; onClose: () => void }) {
  const slotDate = new Date(`${slot.date}T12:00:00`);
  const slotLabel = `${slotDate.toLocaleDateString("tr-TR", { day: "numeric", month: "long", year: "numeric" })} · ${WEEK_DAYS_TR[(slotDate.getDay() + 6) % 7]} · ${slot.time}`;
  if (typeof document === "undefined") return null;

  return createPortal(
    <div className="fixed inset-0 z-[60]" role="presentation" onMouseDown={onClose}>
      <button type="button" onClick={onClose} className="absolute inset-0 bg-[#2a1c14]/20 backdrop-blur-[1px]" aria-label="Yeni ders penceresini kapat" />
      <section
        role="dialog"
        aria-modal="true"
        aria-label="Yeni ders oluştur"
        onMouseDown={(event) => event.stopPropagation()}
        className="fixed left-1/2 top-1/2 z-10 w-[calc(100vw-1.5rem)] max-w-[32.5rem] max-h-[calc(100dvh-1.5rem)] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--surface)] shadow-[0_24px_70px_rgba(52,35,24,.28)]"
      >
        <div className="flex items-start justify-between gap-3 border-b border-[var(--line)] bg-[var(--surface-muted)] px-4 py-3">
          <div>
            <h2 className="text-title">Yeni ders oluştur</h2>
            <p className="mt-1 text-[.75rem] font-semibold text-[var(--muted)]">{slotLabel}</p>
          </div>
          <button type="button" onClick={onClose} className="icon-btn icon-btn-quiet shrink-0" aria-label="Kapat" title="Kapat"><Icon name="close" className="h-4 w-4" /></button>
        </div>
        <div className="max-h-[calc(100dvh-7rem)] overflow-x-hidden overflow-y-auto px-4 py-4 sm:px-5">
          <CreateSeriesForm
            initialDate={slot.date}
            initialDay={slot.day}
            initialTime={slot.time}
            onCreated={(summary) => { onCreated(summary); onClose(); }}
            onCancel={onClose}
          />
        </div>
      </section>
    </div>,
    document.body,
  );
}

function GridTimeLabels({ hourWindow, dragging }: { hourWindow: HourWindow; dragging: boolean }) {
  const totalHours = hourWindow.endHour - hourWindow.startHour;
  return (
    <div className={`sticky left-0 border-r border-t border-[var(--line)] bg-[#fdf9f2] ${dragging ? "z-30 shadow-[8px_0_18px_rgba(80,48,24,.09)]" : "z-10"}`} style={{ height: `${totalHours * GRID_HEIGHT_REM_PER_HOUR}rem` }}>
      {Array.from({ length: totalHours + 1 }, (_, index) => (
        <span key={index} className={`absolute right-2 rounded px-1 text-[.75rem] tabular-nums ${index === 0 ? "translate-y-0" : index === totalHours ? "-translate-y-full" : "-translate-y-1/2"} ${dragging ? "bg-white font-bold text-[var(--foreground)]" : "text-[var(--muted)]"}`} style={{ top: `${(index / totalHours) * 100}%` }}>
          {String(hourWindow.startHour + index).padStart(2, "0")}:00
        </span>
      ))}
    </div>
  );
}

function CurrentTimeLine({ weekDays, hourWindow, now }: { weekDays: Date[]; hourWindow: HourWindow; now: Date }) {
  const todayInWeek = weekDays.some((day) => day.toDateString() === now.toDateString());
  const minutesFromWindowStart = now.getHours() * 60 + now.getMinutes() - hourWindow.startHour * 60;
  const windowMinutes = (hourWindow.endHour - hourWindow.startHour) * 60;
  if (!todayInWeek || minutesFromWindowStart < 0 || minutesFromWindowStart > windowMinutes) return null;

  const offsetRem = (minutesFromWindowStart / 60) * GRID_HEIGHT_REM_PER_HOUR;
  return (
    <div
      className="pointer-events-none absolute inset-x-0 z-30 flex -translate-y-1/2 items-center"
      style={{ top: `calc(3.9rem + ${offsetRem}rem)` }}
      aria-label={`Şu an saat ${formatTime(now)}`}
    >
      <span className="w-[3.4rem] shrink-0 rounded-r-md bg-[var(--brand)] py-1 pr-2 text-right text-[.75rem] font-extrabold tabular-nums text-white shadow-sm">{formatTime(now)}</span>
      <span className="h-2 w-2 -translate-x-1/2 rounded-full bg-[var(--brand)] ring-2 ring-white" />
      <span className="h-px flex-1 -translate-x-1 bg-[var(--brand)] shadow-[0_0_0_1px_rgba(217,102,42,.08)]" />
    </div>
  );
}

function GridDayColumn({
  day,
  lessons,
  colors,
  isAdmin,
  canManage,
  hourWindow,
  draggingId,
  movingId,
  hoverSlot,
  onDragStartLesson,
  onDragEndLesson,
  onDragOverColumn,
  onDropColumn,
  onDoubleClickColumn,
  onOpenLesson,
  now,
}: {
  day: Date;
  lessons: DisplayLesson[];
  colors: Map<string, InstrumentTone>;
  isAdmin: boolean;
  canManage: boolean;
  hourWindow: HourWindow;
  draggingId: string | null;
  movingId: string | null;
  hoverSlot: { minutes: number; label: string; heightPercent: number } | null;
  onDragStartLesson: (event: DragEvent<HTMLElement>, lesson: CalendarLesson) => void;
  onDragEndLesson: () => void;
  onDragOverColumn: (event: DragEvent<HTMLDivElement>) => void;
  onDropColumn: (event: DragEvent<HTMLDivElement>) => void;
  onDoubleClickColumn: (event: MouseEvent<HTMLDivElement>) => void;
  onOpenLesson: (lesson: DisplayLesson) => void;
  now: Date;
}) {
  const entries = lessons.filter((lesson) => new Date(lesson.startAt).toDateString() === day.toDateString());
  const layout = useMemo(() => layoutDayLessons(entries, hourWindow, { minDurationMinutes: LESSON_CARD_MIN_MINUTES }), [entries, hourWindow]);
  const blocks = useMemo(() => buildGridBlocks(entries, layout), [entries, layout]);
  const [openGroup, setOpenGroup] = useState<CalendarLesson[] | null>(null);
  const isToday = day.toDateString() === new Date().toDateString();
  const totalHours = hourWindow.endHour - hourWindow.startHour;
  const totalMinutes = totalHours * 60;

  return (
    <div
      data-testid={`calendar-day-${dateInputValue(day)}`}
      data-start-hour={hourWindow.startHour}
      data-end-hour={hourWindow.endHour}
      onDragOver={onDragOverColumn}
      onDrop={onDropColumn}
      onDoubleClick={onDoubleClickColumn}
      className={`relative border-r border-t border-[var(--line)] last:border-r-0 ${isToday ? "bg-[var(--today-tint-strong)]" : "bg-[#fdf9f2]"} ${hoverSlot ? "outline outline-2 -outline-offset-2 outline-[color:var(--brand)]" : ""}`}
      style={{ height: `${totalHours * GRID_HEIGHT_REM_PER_HOUR}rem` }}
    >
      {Array.from({ length: totalHours - 1 }, (_, index) => (
        <span key={index} className="absolute inset-x-0 border-t border-dashed border-[#f3e4cd]" style={{ top: `${((index + 1) / totalHours) * 100}%` }} />
      ))}

      {/* Sürüklerken bırakılacak saat aralığını gösteren etiket - önceden yalnızca boş, saat
          bilgisi olmayan bir dikdörtgendi, hangi saate bırakılacağı tahmin edilemiyordu
          (kullanıcı geri bildirimi). Yükseklik artık dersin gerçek süresine göre ölçekleniyor. */}
      {hoverSlot && (
        <span
          className="pointer-events-none absolute inset-x-1 z-20 flex items-start justify-center overflow-hidden rounded-md border-2 border-dashed border-[var(--brand)] bg-[var(--brand)]/10 pt-0.5"
          style={{ top: `${(hoverSlot.minutes / totalMinutes) * 100}%`, height: `${hoverSlot.heightPercent}%`, minHeight: "1.6rem" }}
        >
          <span className="rounded-full bg-[var(--brand)] px-2 py-0.5 text-[.75rem] font-bold tabular-nums text-white shadow-sm">{hoverSlot.label}</span>
        </span>
      )}

      {blocks.map((block) => {
        if (block.kind === "group") {
          return (
            <LessonGroupCard
              key={`group-${block.lessons[0]!.id}`}
              lessons={block.lessons}
              top={block.top}
              height={block.height}
              colors={colors}
              now={now}
              onOpen={() => setOpenGroup(block.lessons)}
            />
          );
        }
        const { lesson, position } = block;
        if (lesson.groupMembers) {
          return (
            <ClassCard
              key={lesson.id}
              lesson={lesson}
              position={position}
              tone={colors.get(lesson.instrumentName) ?? INSTRUMENT_TONES[0]}
              showTeacher={isAdmin}
              now={now}
              onOpen={() => onOpenLesson(lesson)}
            />
          );
        }
        const start = new Date(lesson.startAt);
        const end = new Date(lesson.endAt);
        const tone = colors.get(lesson.instrumentName) ?? INSTRUMENT_TONES[0];
        const isPast = end.getTime() <= now.getTime();
        const draggable = canManage && lesson.status === "Normal" && !isPast;
        const isCancelled = lesson.status === "Cancelled";
        const active = isLessonActive(lesson, now);
        const split = position.columns > 1;
        const gapPx = 4;
        const width = `calc(${100 / position.columns}% - ${gapPx + (split ? 0 : 4)}px)`;
        const left = `calc(${(position.column / position.columns) * 100}% + ${gapPx / 2 + (split ? 0 : 2)}px)`;
        return (
          <button
            type="button"
            key={lesson.id}
            data-testid={`calendar-lesson-${lesson.id}`}
            draggable={draggable}
            onDragStart={(event) => onDragStartLesson(event, lesson)}
            onDragEnd={onDragEndLesson}
            onClick={() => onOpenLesson(lesson)}
            onDoubleClick={(event) => event.stopPropagation()}
            title={`${lesson.studentName} · ${lesson.instrumentName} · ${lesson.teacherName}${isPast ? " · Geçmiş ders" : ""}`}
            aria-label={`${lesson.studentName}, ${lesson.instrumentName}, ${formatTime(start)} - ${formatTime(end)}${isPast ? ", geçmiş ders" : ""}${rsvpAlert(lesson) ? `, ${rsvpAlert(lesson)!.label}` : ""}. Detayları aç`}
            className={`pressable absolute z-10 flex flex-col overflow-hidden rounded-lg border border-black/[.04] border-l-4 px-2.5 py-1 text-left shadow-[0_1px_2px_rgba(80,48,24,.08)] transition-opacity ${draggable ? "cursor-grab active:cursor-grabbing" : ""} ${draggingId === lesson.id ? "opacity-20" : "hover:z-20 hover:shadow-md"} ${movingId === lesson.id ? "animate-pulse" : ""} ${isCancelled ? "opacity-55" : isPast ? "opacity-70" : ""} ${active ? "ring-2 ring-[var(--brand)] ring-offset-1" : ""}`}
            style={{ top: `${position.top * 100}%`, height: `${position.height * 100}%`, left, width, minHeight: `${LESSON_CARD_MIN_HEIGHT_REM}rem`, background: tone.bg, borderLeftColor: tone.border, color: tone.text }}
          >
            {/* Kart düzeni: önce kim (öğrenci, kalın), altında ne zaman. Hangi ders olduğunu sol
                şerit + zemin rengi söyler, anahtarı başlıktaki renk açıklamasıdır. Yan yana iki
                kartta yalnızca başlangıç saati yazılır, isim kesilmesin diye. */}
            {/* Enstrüman fligranı (dolgulu silüet, kenardan taşar): hangi ders olduğunu renge ek olarak şekille de
                söyler - renk ayrımı zor görenler ve dar kartlar için. Yazının arkasında kalır. */}
            <InstrumentSilhouette
              instrumentName={lesson.instrumentName}
              // Boyut kart genişliğine bağlı: yan yana bölünmüş dar kartta silüet aynı oranda
              // küçülür, geniş kartta 4.1rem'de durur. Taşma payı da silüetin kendi boyutunun
              // yüzdesi (translate) olduğu için onunla birlikte ölçeklenir.
              className="pointer-events-none absolute bottom-0 right-0 aspect-square h-auto w-[min(4.1rem,55%)] translate-x-[18%] translate-y-[24%] opacity-15"
              style={{ color: tone.border }}
            />
            <span className="relative flex min-w-0 items-center gap-1.5">
              <span className={`min-w-0 flex-1 truncate text-[.8rem] font-bold leading-tight ${isCancelled ? "line-through" : ""}`}>{split ? shortStudentName(lesson.studentName) : lesson.studentName}</span>
              <RsvpAlertBadge lesson={lesson} />
              {active &&<span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-[var(--brand)]" aria-hidden="true" />}
            </span>
            <span className={`relative mt-0.5 block truncate text-[.75rem] tabular-nums opacity-80 ${isCancelled ? "line-through" : ""}`}>
              {split ? formatTime(start) : `${formatTime(start)} – ${formatTime(end)}`}
            </span>
            {/* Öğretmen üçüncü satır: yalnızca sığdığı uzunluktaki (≥60 dk) derslerde, yoksa yarım
                kesilmiş bir satır görünüyordu. */}
            {isAdmin && !split && lessonDurationMinutes(lesson) >= 60 && <span className="relative mt-auto block truncate text-[.75rem] opacity-65">{lesson.teacherName}</span>}
          </button>
        );
      })}

      {/* Modal portal ile body'ye çizilse de React olayları bileşen ağacında kabarır: listede
          çift tıklama sütunun "yeni ders" hızlı ekleme davranışını tetiklemesin. */}
      {openGroup && (
        <span className="contents" onDoubleClick={(event) => event.stopPropagation()}>
          <LessonGroupDialog
            lessons={openGroup}
            colors={colors}
            isAdmin={isAdmin}
            now={now}
            onOpenLesson={(lesson) => { setOpenGroup(null); onOpenLesson(lesson); }}
            onClose={() => setOpenGroup(null)}
          />
        </span>
      )}
    </div>
  );
}

// Aynı anda en fazla bu kadar ders yan yana ayrı kart olarak çizilir. Fazlası sütunu okunmaz
// şeritlere bölüyordu (8 ders = 8 tane "0…" kutusu); onun yerine tek bir grup kartı gösterilir.
const MAX_SIDE_BY_SIDE = 2;

type GridBlock =
  | { kind: "lesson"; lesson: DisplayLesson; position: LessonLayout }
  | { kind: "group"; lessons: CalendarLesson[]; top: number; height: number };

function buildGridBlocks(entries: DisplayLesson[], layout: Map<string, LessonLayout>): GridBlock[] {
  const clusters = new Map<number, { lesson: DisplayLesson; position: LessonLayout }[]>();
  for (const lesson of entries) {
    const position = layout.get(lesson.id);
    if (!position) continue;
    const members = clusters.get(position.cluster) ?? [];
    members.push({ lesson, position });
    clusters.set(position.cluster, members);
  }
  const blocks: GridBlock[] = [];
  for (const members of clusters.values()) {
    if (members[0]!.position.columns <= MAX_SIDE_BY_SIDE) {
      for (const member of members) blocks.push({ kind: "lesson", ...member });
      continue;
    }
    const top = Math.min(...members.map((member) => member.position.top));
    const bottom = Math.max(...members.map((member) => member.position.top + member.position.height));
    blocks.push({
      kind: "group",
      // Taşan kümede grup dersi öğrencileri tek tek listelenir (pencere ders bazında açılır).
      lessons: members.flatMap((member) => member.lesson.groupMembers ?? [member.lesson]).sort((a, b) => a.startAt.localeCompare(b.startAt) || a.studentName.localeCompare(b.studentName, "tr-TR")),
      top,
      height: bottom - top,
    });
  }
  return blocks;
}

// Grup dersi sınıf kartı: tek ders kartıyla aynı yerde ve renkte, ama öğrenci adı yerine grup
// adı, doluluk ve öğrenci baş harfleri. Sürüklenmez - grubun saati Grup dersleri ekranından
// değişir; tek öğrencinin dersi açılan listeden düzenlenir (iptal, yoklama, taşıma).
function ClassCard({ lesson, position, tone, showTeacher, now, onOpen }: { lesson: DisplayLesson; position: LessonLayout; tone: InstrumentTone; showTeacher: boolean; now: Date; onOpen: () => void }) {
  const members = lesson.groupMembers ?? [];
  const start = new Date(lesson.startAt);
  const end = new Date(lesson.endAt);
  const isPast = end.getTime() <= now.getTime();
  const active = members.some((member) => isLessonActive(member, now));
  const split = position.columns > 1;
  const gapPx = 4;
  const width = `calc(${100 / position.columns}% - ${gapPx + (split ? 0 : 4)}px)`;
  const left = `calc(${(position.column / position.columns) * 100}% + ${gapPx / 2 + (split ? 0 : 2)}px)`;
  const flagged = members.find((member) => member.rsvpResponse === "NotAttending" && rsvpAlert(member)) ?? members.find((member) => rsvpAlert(member));
  const shown = members.slice(0, split ? 3 : 6);
  return (
    <button
      type="button"
      data-testid={`calendar-class-${lesson.lessonGroupId}`}
      onClick={onOpen}
      onDoubleClick={(event) => event.stopPropagation()}
      title={`${lesson.studentName} · ${groupHeadcount(lesson)} · ${lesson.teacherName}`}
      aria-label={`Grup dersi ${lesson.studentName}, ${lesson.instrumentName}, ${formatTime(start)} - ${formatTime(end)}, ${groupHeadcount(lesson)}${isPast ? ", geçmiş ders" : ""}. Öğrenci listesini aç`}
      className={`pressable absolute z-10 flex flex-col overflow-hidden rounded-lg border-2 border-dashed px-2.5 py-1 text-left shadow-[0_1px_2px_rgba(80,48,24,.08)] hover:z-20 hover:shadow-md ${isPast ? "opacity-70" : ""} ${active ? "ring-2 ring-[var(--brand)] ring-offset-1" : ""}`}
      style={{ top: `${position.top * 100}%`, height: `${position.height * 100}%`, left, width, minHeight: `${LESSON_CARD_MIN_HEIGHT_REM}rem`, background: tone.bg, borderColor: tone.border, color: tone.text }}
    >
      <InstrumentSilhouette
        instrumentName={lesson.instrumentName}
        className="pointer-events-none absolute bottom-0 right-0 aspect-square h-auto w-[min(4.1rem,55%)] translate-x-[18%] translate-y-[24%] opacity-15"
        style={{ color: tone.border }}
      />
      <span className="relative flex min-w-0 items-center gap-1.5">
        <span className="shrink-0 rounded px-1 text-[.65rem] font-extrabold uppercase tracking-[.06em] text-white" style={{ background: tone.border }}>Grup</span>
        <span className="min-w-0 flex-1 truncate text-[.8rem] font-bold leading-tight">{lesson.studentName}</span>
        {flagged && <RsvpAlertBadge lesson={flagged} />}
      </span>
      <span className="relative mt-0.5 block truncate text-[.75rem] tabular-nums opacity-80">
        {split ? formatTime(start) : `${formatTime(start)} – ${formatTime(end)}`} · {groupHeadcount(lesson)}
      </span>
      <span className="relative mt-1 flex min-w-0 items-center">
        {shown.map((member, index) => (
          <span
            key={member.id}
            className={`grid h-5 w-5 shrink-0 place-items-center rounded-full border-[1.5px] border-white bg-white/80 text-[.6rem] font-extrabold ${index > 0 ? "-ml-1.5" : ""}`}
            style={{ color: tone.text, boxShadow: `inset 0 0 0 1.5px ${tone.border}`, zIndex: shown.length - index }}
            aria-hidden="true"
          >
            {studentInitials(member.studentName)}
          </span>
        ))}
        {members.length > shown.length && <span className="ml-1 text-[.65rem] font-bold">+{members.length - shown.length}</span>}
      </span>
      {showTeacher && !split && lessonDurationMinutes(lesson) >= 60 && <span className="relative mt-auto block truncate text-[.75rem] opacity-65">{lesson.teacherName}</span>}
    </button>
  );
}

function LessonGroupCard({ lessons, top, height, colors, now, onOpen }: { lessons: CalendarLesson[]; top: number; height: number; colors: Map<string, InstrumentTone>; now: Date; onOpen: () => void }) {
  const first = new Date(lessons[0]!.startAt);
  const last = new Date(Math.max(...lessons.map((lesson) => new Date(lesson.endAt).getTime())));
  const active = lessons.some((lesson) => isLessonActive(lesson, now));
  const allPast = last.getTime() <= now.getTime();
  // Enstrüman başına kaç ders olduğu: grup kartı "ne var burada" sorusunu açmadan yanıtlasın.
  const byInstrument = [...lessons.reduce((map, lesson) => map.set(lesson.instrumentName, (map.get(lesson.instrumentName) ?? 0) + 1), new Map<string, number>())]
    .sort((a, b) => b[1] - a[1]);
  const shown = lessons.slice(0, 4);
  return (
    <button
      type="button"
      onClick={onOpen}
      onDoubleClick={(event) => event.stopPropagation()}
      aria-label={`${formatTime(first)} – ${formatTime(last)} arası ${lessons.length} ders: ${byInstrument.map(([name, count]) => `${count} ${name}`).join(", ")}. Listeyi aç`}
      className={`pressable absolute inset-x-[3px] z-10 flex flex-col gap-0.5 overflow-hidden rounded-lg border border-[var(--line)] bg-white px-2 py-1 text-left shadow-[0_1px_2px_rgba(80,48,24,.08)] hover:z-20 hover:border-[var(--brand)] hover:shadow-md ${allPast ? "opacity-70" : ""} ${active ? "ring-2 ring-[var(--brand)] ring-offset-1" : ""}`}
      style={{ top: `${top * 100}%`, height: `${height * 100}%`, minHeight: `${LESSON_CARD_MIN_HEIGHT_REM}rem` }}
    >
      {/* Üst üste binen baş harf rozetleri (enstrüman renginde): kimler ve hangi dersler, tek
          bakışta. 45 dakikalık kartta iki satır sığar; önce rozetler, altında saat aralığı. */}
      <span className="flex items-center gap-1.5">
        <span className="flex min-w-0 items-center">
          {shown.map((lesson, index) => {
            const tone = colors.get(lesson.instrumentName) ?? INSTRUMENT_TONES[0];
            return (
              <span
                key={lesson.id}
                className={`grid h-5 w-5 shrink-0 place-items-center rounded-full border-[1.5px] border-white text-[.6rem] font-extrabold ${index > 0 ? "-ml-1.5" : ""} ${lesson.status === "Cancelled" ? "opacity-50" : ""}`}
                style={{ background: tone.bg, color: tone.text, boxShadow: `inset 0 0 0 1.5px ${tone.border}`, zIndex: shown.length - index }}
                aria-hidden="true"
              >
                {studentInitials(lesson.studentName)}
              </span>
            );
          })}
        </span>
        {/* Gruptaki derslerden biri için veli olumsuz yanıt verdiyse: en ağır olanı göster. */}
        {(() => {
          const flagged = lessons.find((lesson) => lesson.rsvpResponse === "NotAttending" && rsvpAlert(lesson)) ?? lessons.find((lesson) => rsvpAlert(lesson));
          return flagged ? <span className="ml-auto"><RsvpAlertBadge lesson={flagged} /></span> : null;
        })()}
        <span className={`${lessons.some((lesson) => rsvpAlert(lesson)) ? "" : "ml-auto "}shrink-0 rounded-full bg-[var(--foreground)] px-1.5 text-[.75rem] font-extrabold leading-[1.15rem] text-white`}>{lessons.length} ders</span>
      </span>
      <span className="truncate text-[.75rem] font-semibold tabular-nums text-[var(--muted)]">{formatTime(first)} – {formatTime(last)}</span>
    </button>
  );
}

function LessonGroupDialog({ lessons, title, subtitle, colors, isAdmin, now, onOpenLesson, onClose, onGroupCancelled }: { lessons: CalendarLesson[]; title?: string; subtitle?: string; colors: Map<string, InstrumentTone>; isAdmin: boolean; now: Date; onOpenLesson: (lesson: CalendarLesson) => void; onClose: () => void; onGroupCancelled?: (message: string) => void }) {
  const first = new Date(lessons[0]!.startAt);
  const last = new Date(Math.max(...lessons.map((lesson) => new Date(lesson.endAt).getTime())));
  return (
    <Modal
      open
      title={title ?? `Çakışan ${lessons.length} ders`}
      description={`${first.toLocaleDateString("tr-TR", { weekday: "long", day: "numeric", month: "long" })} · ${formatTime(first)} – ${formatTime(last)}${subtitle ? ` · ${subtitle}` : ""}`}
      onClose={onClose}
    >
      <ul className="space-y-1.5">
        {lessons.map((lesson) => {
          const tone = colors.get(lesson.instrumentName) ?? INSTRUMENT_TONES[0];
          const active = isLessonActive(lesson, now);
          return (
            <li key={lesson.id}>
              <button
                type="button"
                onClick={() => onOpenLesson(lesson)}
                className={`pressable relative flex min-h-14 w-full items-center gap-3 overflow-hidden rounded-lg border border-black/[.04] border-l-4 px-3 py-2 text-left shadow-[0_1px_2px_rgba(80,48,24,.08)] hover:shadow-md ${lesson.status === "Cancelled" ? "opacity-60" : ""} ${active ? "ring-2 ring-[var(--brand)]" : ""}`}
                style={{ background: tone.bg, borderLeftColor: tone.border, color: tone.text }}
              >
                {/* Izgaradaki ders kartıyla aynı dil: önce öğrenci, altında saat; enstrümanı sağdaki
                    silüet fligran ve alt satırdaki ad söyler. */}
                <InstrumentSilhouette
                  instrumentName={lesson.instrumentName}
                  className="pointer-events-none absolute -bottom-4 -right-2 h-[4.6rem] w-[4.6rem] opacity-15"
                  style={{ color: tone.border }}
                />
                <span className="relative min-w-0 flex-1">
                  <span className="flex items-center gap-1.5">
                    <span className={`truncate text-sm font-bold ${lesson.status === "Cancelled" ? "line-through" : ""}`}>{lesson.studentName}</span>
                    <RsvpAlertBadge lesson={lesson} labeled />
                    {active && <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-[var(--brand)]" aria-hidden="true" />}
                  </span>
                  <span className="mt-0.5 block truncate text-[.75rem] tabular-nums opacity-80">
                    {formatTime(new Date(lesson.startAt))} – {formatTime(new Date(lesson.endAt))} · <span className="font-bold">{lesson.instrumentName}</span>{isAdmin ? ` · ${lesson.teacherName}` : ""}
                  </span>
                </span>
                {lesson.status !== "Normal" && <span className="relative"><LessonStatusChip lesson={lesson} /></span>}
              </button>
            </li>
          );
        })}
      </ul>
      {onGroupCancelled && <GroupDayCancel lessons={lessons} onCancelled={onGroupCancelled} />}
    </Modal>
  );
}

// Grup dersinin (Resim) o günkü oturumunu toptan iptal: tatil, öğretmen gelemedi gibi okul
// kaynaklı durumlar. Telafi kararı tekil iptaldeki gibi açıkça seçilir.
function GroupDayCancel({ lessons, onCancelled }: { lessons: CalendarLesson[]; onCancelled: (message: string) => void }) {
  const cancelGroupDay = useCancelGroupDay();
  const [choice, setChoice] = useState<"with-makeup" | "without-makeup" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const groupId = lessons[0]?.lessonGroupId;
  // Tekil iptaldeki kuralla aynı: yalnızca Normal ders iptal edilebilir.
  const cancellable = lessons.filter((lesson) => lesson.status === "Normal");
  if (!groupId || !lessons.every((lesson) => lesson.lessonGroupId === groupId) || !cancellable.length) return null;

  async function confirm() {
    if (!choice || !groupId) return;
    setError(null);
    try {
      const result = await cancelGroupDay.mutateAsync({ groupId, startAt: lessons[0]!.startAt, grantMakeupCredit: choice === "with-makeup" });
      onCancelled(result.makeupCreditsEarned
        ? `Grup dersi iptal edildi: ${result.cancelledLessons} öğrenciye telafi hakkı tanımlandı.`
        : `Grup dersi telafisiz iptal edildi (${result.cancelledLessons} öğrenci).`);
    } catch (err) {
      setError(err instanceof ApiError ? (err.detail ?? err.title) : "Grup dersi iptal edilemedi.");
    }
  }

  return (
    <div className="mt-4 border-t border-[var(--line)] pt-3">
      {error && <p role="alert" className="mb-2 text-sm font-bold text-[var(--danger-strong)]">{error}</p>}
      {choice ? (
        <div className="rounded-xl border border-[var(--danger)] bg-[var(--danger-soft)] p-3">
          <p className="text-sm font-bold">{choice === "with-makeup" ? "Bu grup dersi iptal edilip öğrencilere telafi hakkı tanımlansın mı?" : "Bu grup dersi telafi hakkı verilmeden iptal edilsin mi?"}</p>
          <p className="text-meta mt-1">Gruptaki {cancellable.length} öğrencinin {new Date(lessons[0]!.startAt).toLocaleDateString("tr-TR", { day: "numeric", month: "long" })} {formatTime(new Date(lessons[0]!.startAt))} dersi iptal edilir; diğer haftalar değişmez.</p>
          <div className="mt-3 flex flex-col gap-2 sm:flex-row">
            <button type="button" disabled={cancelGroupDay.isPending} onClick={confirm} className="pressable min-h-11 rounded-xl bg-[var(--danger-strong)] px-4 text-sm font-bold text-white disabled:opacity-60">{cancelGroupDay.isPending ? "İptal ediliyor…" : "Evet, iptal et"}</button>
            <button type="button" disabled={cancelGroupDay.isPending} onClick={() => setChoice(null)} className="pressable min-h-11 rounded-xl border border-[var(--line)] bg-white px-4 text-sm font-bold">Vazgeç</button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-2 sm:flex-row">
          <button type="button" onClick={() => setChoice("with-makeup")} className="pressable min-h-11 rounded-xl border border-[var(--danger)] bg-white px-4 text-sm font-bold text-[var(--danger-strong)]">Grup dersini iptal et + telafi</button>
          <button type="button" onClick={() => setChoice("without-makeup")} className="pressable min-h-11 rounded-xl border border-[var(--line)] bg-white px-4 text-sm font-bold text-[var(--danger-strong)]">Telafisiz iptal</button>
        </div>
      )}
    </div>
  );
}

function AgendaLessonCard({ lesson, tone, showTeacher, active = false, onOpen }: { lesson: DisplayLesson; tone: InstrumentTone; showTeacher: boolean; active?: boolean; onOpen: () => void }) {
  const start = new Date(lesson.startAt);
  const end = new Date(lesson.endAt);
  const time = `${formatTime(start)}–${formatTime(end)}`;
  // Telefonda saat ayrı bir sütun değil, ikinci satırın başında durur: ayrı sütun + sol girinti +
  // durum etiketi öğrenci adına ~60px bırakıyor, adlar "Lara Ar…" diye kesiliyordu.
  return (
    <button type="button" onClick={onOpen} className={`pressable flex min-h-12 w-full items-center gap-2.5 rounded-xl border bg-white px-2.5 py-2 text-left shadow-sm hover:border-[var(--brand)] sm:gap-3 ${active ? "border-[var(--brand)] ring-2 ring-[var(--brand)]/15" : "border-[var(--line)]"}`}>
      <span className="h-9 w-1 shrink-0 rounded-full" style={{ background: tone.border }} />
      <span className="hidden w-20 shrink-0 text-[.75rem] font-bold tabular-nums sm:block" style={{ color: tone.text }}>{time}</span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="block truncate text-xs font-bold">{lesson.studentName}</span>
          <RsvpAlertBadge lesson={lesson} labeled />
          {active && <span className="shrink-0 rounded-full bg-[var(--brand)] px-2 py-0.5 text-[.75rem] font-extrabold uppercase text-white">Şimdi</span>}
        </span>
        <span className="block truncate text-[.75rem] text-[var(--muted)]">
          <span className="font-bold tabular-nums sm:hidden" style={{ color: tone.text }}>{time} · </span>
          {groupHeadcount(lesson) ? `${groupHeadcount(lesson)} · ` : ""}{lesson.instrumentName}{showTeacher ? ` · ${lesson.teacherName}` : ""}
        </span>
      </span>
      <LessonStatusChip lesson={lesson} />
    </button>
  );
}

function UpcomingLessonsRail({
  lessons,
  colors,
  now,
  loading,
  error,
  retrying,
  onRetry,
  onOpenWeek,
}: {
  lessons: CalendarLesson[];
  colors: Map<string, InstrumentTone>;
  now: Date;
  loading: boolean;
  error: boolean;
  retrying: boolean;
  onRetry: () => void;
  onOpenWeek: () => void;
}) {
  // Aynı saatte birden fazla ders olabilir (ör. piyano ve bateri yan yana) - hepsi
  // listelenir; yalnızca ilkini göstermek diğer dersleri akıştan tamamen düşürüyordu.
  const activeLessons = lessons
    .filter((lesson) => isLessonActive(lesson, now))
    .sort((a, b) => a.startAt.localeCompare(b.startAt));
  const upcomingLessons = lessons
    .filter((lesson) => (lesson.status === "Normal" || lesson.status === "Makeup") && new Date(lesson.startAt).getTime() > now.getTime())
    .sort((a, b) => a.startAt.localeCompare(b.startAt))
    .slice(0, 5);

  return (
    <aside className="app-card overflow-hidden 2xl:sticky 2xl:top-5" aria-label="Canlı ders akışı">
      <div className="flex items-center justify-between border-b border-[var(--line)] px-4 py-4">
        <div>
          <p className="text-micro text-[var(--brand-strong)]">Canlı akış</p>
          <h2 className="text-title mt-1">Şimdi ve yaklaşanlar</h2>
        </div>
        <span className="relative flex h-3 w-3" aria-hidden="true">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[var(--brand)] opacity-30" />
          <span className="relative inline-flex h-3 w-3 rounded-full bg-[var(--brand)]" />
        </span>
      </div>

      <div className="p-3">
        {loading ? (
          <div className="space-y-3">
            <div className="skeleton h-32 rounded-xl" />
            {Array.from({ length: 3 }, (_, index) => <div key={index} className="skeleton h-16 rounded-xl" />)}
          </div>
        ) : error ? (
          // Hata boş liste gibi görünmesin ("planlanmış ders yok" yanıltıcı olur).
          <div className="rounded-xl bg-[var(--surface-muted)] px-3 py-6 text-center">
            <p className="text-sm font-bold">Yaklaşan dersler yüklenemedi</p>
            <p className="text-meta mt-1">Bağlantıyı kontrol edip yeniden deneyebilirsin.</p>
            <button type="button" onClick={onRetry} disabled={retrying} className="btn btn-quiet mt-3 disabled:opacity-50">{retrying ? "Yükleniyor…" : "Tekrar dene"}</button>
          </div>
        ) : (
          <>
            {activeLessons.length ? (
              // Takvim altında tam genişlikteyken aynı anda süren dersler yan yana dizilir, satırda
              // en fazla 5 (sütun genişliği satırın 1/5'inden küçük olamaz). Daha az ders satırı
              // paylaşarak doldurur; 2xl'deki dar yan sütunda 13rem tek sütuna düşürür.
              <div className="grid grid-cols-[repeat(auto-fit,minmax(max(13rem,calc((100%_-_4*0.5rem)/5)),1fr))] gap-2">
                {activeLessons.map((lesson) => (
                  <ActiveLessonCard key={lesson.id} lesson={lesson} tone={colors.get(lesson.instrumentName) ?? INSTRUMENT_TONES[0]} now={now} />
                ))}
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-[#e7cbaa] bg-[#fffaf4] px-3 py-4 text-center">
                <span className="mx-auto grid h-9 w-9 place-items-center rounded-full bg-[var(--brand-soft)] text-[var(--brand)]"><Icon name="clock" className="h-4 w-4" /></span>
                <p className="mt-2 text-xs font-bold">Şu anda ders yok</p>
                <p className="mt-1 text-[.75rem] leading-relaxed text-[var(--muted)]">Sıradaki ders başladığında burada canlı olarak vurgulanacak.</p>
              </div>
            )}

            <div className="mb-2 mt-4 flex items-center justify-between px-1">
              <h3 className="text-xs font-extrabold">Yaklaşan dersler</h3>
              <span className="rounded-full bg-[var(--surface-muted)] px-2 py-1 text-[.75rem] font-bold text-[var(--muted)]">{upcomingLessons.length}</span>
            </div>

            <div className="space-y-1.5">
              {upcomingLessons.map((lesson, index) => (
                <UpcomingLessonItem key={lesson.id} lesson={lesson} tone={colors.get(lesson.instrumentName) ?? INSTRUMENT_TONES[index % INSTRUMENT_TONES.length]} now={now} first={index === 0} />
              ))}
              {!upcomingLessons.length && <p className="rounded-xl bg-[var(--surface-muted)] px-3 py-4 text-center text-xs text-[var(--muted)]">Önümüzdeki 14 günde planlanmış ders yok.</p>}
            </div>
          </>
        )}
      </div>

      <button type="button" onClick={onOpenWeek} className="pressable flex min-h-11 w-full items-center justify-center gap-2 border-t border-[var(--line)] bg-[#fffaf4] text-xs font-bold text-[var(--brand-strong)] hover:bg-[var(--brand-soft)]">
        <Icon name="calendar" className="h-3.5 w-3.5" /> Bugünün haftasına dön
      </button>
    </aside>
  );
}

function ActiveLessonCard({ lesson, tone, now }: { lesson: DisplayLesson; tone: InstrumentTone; now: Date }) {
  const start = new Date(lesson.startAt);
  const end = new Date(lesson.endAt);
  const duration = Math.max(1, end.getTime() - start.getTime());
  const progress = Math.min(100, Math.max(0, ((now.getTime() - start.getTime()) / duration) * 100));
  const remaining = Math.max(1, Math.ceil((end.getTime() - now.getTime()) / 60000));

  return (
    <article className="overflow-hidden rounded-xl border shadow-sm" style={{ borderColor: tone.border, background: tone.bg, color: tone.text }}>
      <div className="p-4">
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <span className="rounded-full bg-white/75 px-2 py-1 text-[.75rem] font-extrabold uppercase tracking-[.08em]">Şu an derste</span>
          <span className="text-[.75rem] font-bold tabular-nums">{formatTime(start)}–{formatTime(end)}</span>
        </div>
        <h3 className="mt-3 text-sm font-extrabold">{lesson.studentName}</h3>
        <p className="mt-1 text-[.75rem] font-semibold opacity-75">{groupHeadcount(lesson) ? `${groupHeadcount(lesson)} · ` : ""}{lesson.instrumentName} · {lesson.teacherName}</p>
        <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/65">
          <span className="block h-full rounded-full transition-[width] duration-500" style={{ width: `${progress}%`, background: tone.border }} />
        </div>
        <p className="mt-1.5 text-right text-[.75rem] font-bold opacity-70">Yaklaşık {remaining} dk kaldı</p>
      </div>
    </article>
  );
}

function UpcomingLessonItem({ lesson, tone, now, first }: { lesson: DisplayLesson; tone: InstrumentTone; now: Date; first: boolean }) {
  const start = new Date(lesson.startAt);
  const tomorrow = addDays(now, 1);
  const dayLabel = start.toDateString() === now.toDateString()
    ? "Bugün"
    : start.toDateString() === tomorrow.toDateString()
      ? "Yarın"
      : start.toLocaleDateString("tr-TR", { weekday: "short", day: "numeric", month: "short" });

  return (
    <article className={`flex items-center gap-2.5 rounded-xl border p-2.5 ${first ? "border-[var(--line)] bg-white shadow-sm" : "border-transparent bg-[#fffaf4]"}`}>
      <span className="h-10 w-1 shrink-0 rounded-full" style={{ background: tone.border }} />
      <span className="w-12 shrink-0">
        <span className="block text-[.75rem] font-bold text-[var(--muted)]">{dayLabel}</span>
        <span className="mt-0.5 block text-xs font-extrabold tabular-nums">{formatTime(start)}</span>
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[.75rem] font-extrabold">{lesson.studentName}</span>
        <span className="mt-0.5 block truncate text-[.75rem] text-[var(--muted)]">{groupHeadcount(lesson) ? `${groupHeadcount(lesson)} · ` : ""}{lesson.instrumentName} · {lesson.teacherName}</span>
      </span>
      {first && <Icon name="chevron" className="h-3.5 w-3.5 shrink-0 text-[var(--brand)]" />}
    </article>
  );
}

// Veli "gelemiyor" ya da "gecikecek" dediyse ders kartında ünlem görünür (kullanıcı isteği);
// aynı durum öğretmene bildirim olarak da düşer (sunucu: RsvpStaffNotice). Yalnızca henüz
// yapılmamış derslerde: tamamlanmış dersin RSVP'si artık uyarı değil.
function rsvpAlert(lesson: CalendarLesson): { label: string; shortLabel: string; className: string } | null {
  if (lesson.status !== "Normal" && lesson.status !== "Makeup") return null;
  if (lesson.rsvpResponse === "NotAttending") return { label: "Veli: gelemiyor", shortLabel: "Gelemiyor", className: "bg-[var(--danger)]" };
  if (lesson.rsvpResponse === "AttendingLate") return { label: "Veli: gecikecek", shortLabel: "Gecikecek", className: "bg-[var(--warning-strong)]" };
  return null;
}

// Izgaradaki dar kartta yalnızca olumsuz yanıtın ünlemi sığar; açılan listede, ajandada ve ders
// ayrıntısında (labeled) üç yanıtın üçü de yazıyla görünür - kullanıcı isteği: "geliyor,
// gecikeceğim, gelemiyorum cevapları açıldığında öğrencinin üzerinde yazı olarak çıksın".
function RsvpAlertBadge({ lesson, labeled = false }: { lesson: CalendarLesson; labeled?: boolean }) {
  const alert = rsvpAlert(lesson);
  if (labeled && !alert && lesson.rsvpResponse === "Attending" && (lesson.status === "Normal" || lesson.status === "Makeup")) {
    return (
      <span title="Veli: geliyor" className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--success-strong)] px-2 py-0.5 text-[.75rem] font-extrabold leading-tight text-white">
        <span aria-hidden="true">✓</span>
        <span className="sr-only">Veli: </span>Geliyor
      </span>
    );
  }
  if (!alert) return null;
  if (labeled) {
    return (
      <span title={alert.label} className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[.75rem] font-extrabold leading-tight text-white ${alert.className}`}>
        <span aria-hidden="true">!</span>
        <span className="sr-only">Veli: </span>{alert.shortLabel}
      </span>
    );
  }
  return (
    <span role="img" aria-label={alert.label} title={alert.label} className={`grid h-4 w-4 shrink-0 place-items-center rounded-full text-[.7rem] font-black leading-none text-white ${alert.className}`}>!</span>
  );
}

function LessonStatusChip({ lesson }: { lesson: CalendarLesson }) {
  const config: Record<CalendarLesson["status"], { label: string; className: string }> = {
    Normal: { label: "Planlandı", className: "bg-[var(--success-soft)] text-[var(--success-strong)]" },
    Rescheduled: { label: "Ertelendi", className: "bg-[var(--warning-soft)] text-[var(--warning-strong)]" },
    Cancelled: { label: "İptal", className: "bg-[var(--danger-soft)] text-[var(--danger-strong)]" },
    Completed: { label: "Tamamlandı", className: "bg-[#e6dcf6] text-[#4b3777]" },
    Makeup: { label: "Telafi", className: "bg-[#e0dbc4] text-[#48521f]" },
  };
  const { label, className } = config[lesson.status];
  return <span className={`shrink-0 rounded-full px-2 py-1 text-[.75rem] font-bold ${className}`}>{label}</span>;
}

function LessonDetailsDialog({ lesson, isAdmin, canManage, now, onUpdated, onPlanMakeup, onClose }: { lesson: CalendarLesson; isAdmin: boolean; canManage: boolean; now: Date; onUpdated: (message?: string) => void; onPlanMakeup: (lesson: CalendarLesson) => void; onClose: () => void }) {
  const start = new Date(lesson.startAt);
  const end = new Date(lesson.endAt);
  const duration = Math.round((end.getTime() - start.getTime()) / 60000);
  const updateLesson = useUpdateLesson();
  const markAttendance = useMarkAttendance(lesson.id);
  const cancelLesson = useCancelLesson();
  const endSeries = useEndLessonSeries();
  // Telafi hakkı iptal edilen derste ya da yoklaması "Mazeretli" girilmiş (dolayısıyla
  // tamamlanmış) derste doğar; hangisi olduğuna sunucudaki hak kaydı karar verir.
  const makeupSource = lesson.status === "Cancelled" || lesson.status === "Completed";
  const { data: makeupCredits } = useMakeupCredits(makeupSource ? lesson.studentId : "");
  const { data: students } = useStudents();
  const { data: teachers } = useTeachers();
  const [editing, setEditing] = useState(false);
  const [studentId, setStudentId] = useState(lesson.studentId);
  const [teacherId, setTeacherId] = useState(lesson.teacherId);
  const [dateValue, setDateValue] = useState(() => dateInputValue(start));
  const [timeValue, setTimeValue] = useState(() => timeInputValue(start));
  const [durationValue, setDurationValue] = useState(() => String(duration));
  const [error, setError] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<"absent" | "cancel-with-makeup" | "cancel-without-makeup" | "cancel-by-guardian" | "undo-makeup" | null>(null);
  const [swapping, setSwapping] = useState(false);
  const { data: enrollments } = useEnrollments(studentId);
  const eligibleEnrollments = enrollments?.filter((item) => item.status === "Active" && item.instrumentId === lesson.instrumentId) ?? [];
  const eligibleTeacherIds = new Set(eligibleEnrollments.map((item) => item.teacherId));
  const eligibleTeachers = teachers?.filter((teacher) => teacher.status === "Active" && eligibleTeacherIds.has(teacher.id)) ?? [];
  // Admin ve öğretmen takvimdeki her PLANLI dersi iptal edebilir, telafi tanımlayabilir ve
  // güncelleyebilir - dersin saati gelmiş ya da geçmiş olsa bile. Öğretmende düğmeler ders
  // başlayınca kayboluyordu ve derste olan öğrenciye telafi tanımlayamıyordu (kullanıcı isteği).
  // Öğretmen yalnızca kendi dersini görür ve geçmişe TAŞIYAMAZ: sunucu (CancelLesson/UpdateLesson)
  // öğretmeni kendi dersiyle, taşımayı da gelecek bir saatle sınırlar; handleSave aynısını önden söyler.
  // Tamamlanmış/iptal edilmiş ders hiç kimsede düzenlenmez - bu bir yetki değil, domain
  // invariant'ı (Lesson.Cancel / UpdateLesson `Status != Normal` ile reddeder).
  // Planlanmış telafi dersi de taşınabilir; öğrencisi değişmez (hak o öğrencinin) ve yeni
  // gün telafi hakkının penceresinde kalmalı - sınırı sunucu uygular (UpdateLesson.cs).
  const isMakeupLesson = lesson.status === "Makeup";
  const canEdit = canManage && (lesson.status === "Normal" || isMakeupLesson);
  const canMarkAbsent = canManage && lesson.status === "Normal" && start.getTime() <= now.getTime();
  const canCorrectAttendance = canManage && lesson.status === "Completed" && Boolean(lesson.attendanceStatus);
  const canCancelWithMakeup = canManage && lesson.status === "Normal";
  // Yanlış öğrenciye/saate açılmış telafi dersi geri alınır: ders kalkar, harcadığı hak öğrenciye
  // döner, yeni hak doğmaz (CancelLesson.UndoMakeupAsync). Normal iptal butonları burada yanlış olurdu.
  const canUndoMakeup = canManage && isMakeupLesson;
  const canRestore = canRestoreLesson(lesson, canManage, isAdmin, now);
  const [restoring, setRestoring] = useState(false);
  const canSwap = canSwapLesson(lesson, canManage, isAdmin, now);
  // Yalnızca onay metni için: kararı sunucu verir (CancelLesson.cs, Policy:MakeupNoticeHours = 24).
  const guardianNoticeEnough = start.getTime() - now.getTime() >= 24 * 60 * 60 * 1000;
  const canPlanMakeup = canManage && makeupSource && Boolean(makeupCredits?.some((credit) =>
    credit.sourceLessonId === lesson.id && credit.status === "Available" && new Date(credit.expiresAt).getTime() >= now.getTime()));
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  useDialogBehavior(onClose, closeButtonRef);

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const minutes = Number(durationValue);
    const nextStart = dateTimeFromInputs(dateValue, timeValue);
    if (!Number.isFinite(nextStart.getTime()) || !Number.isInteger(minutes) || minutes < 15 || minutes > 180) {
      setError("Geçerli bir tarih, saat ve 15–180 dakika arasında bir süre girin.");
      return;
    }
    // Geçmişe taşıma yalnızca Admin'de - sunucu da aynı kuralı uygular (UpdateLesson.cs).
    if (!isAdmin && nextStart.getTime() < Date.now()) {
      setError("Geçmiş bir tarih veya saate ders planlanamaz.");
      return;
    }
    try {
      await updateLesson.mutateAsync({
        lessonId: lesson.id,
        studentId,
        teacherId,
        startAt: nextStart.toISOString(),
        durationMinutes: minutes,
        // İptal bu formdan yapılmaz: iptal düğmeleri telafi kararını ve iptal edeni açıkça
        // soruyor, buradaki "Durum: İptal" ise her zaman soru sormadan telafi hakkı veriyordu.
        status: "Normal",
      });
      onUpdated();
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? (err.detail ?? err.title) : "Ders güncellenemedi.");
    }
  }

  // scope "series": haftalık program bu dersle birlikte biter. Önce seri kapatılır, sonra bu
  // ders iptal edilir - ikinci adım düşerse ders takvimde kalır ve tek ders olarak yeniden
  // iptal edilebilir (ters sırada ders gizlenir, seriyi bitirecek giriş noktası kalmazdı).
  async function handleConfirmedAction(scope: "single" | "series" = "single") {
    if (!confirmAction) return;
    setError(null);
    const endsSeries = scope === "series" && confirmAction !== "absent" && Boolean(lesson.lessonSeriesId);
    if (endsSeries) {
      try {
        // Sunucu "bu tarihten sonraki dersler"i dersin UTC gününe göre seçer; aynı günü gönder.
        await endSeries.mutateAsync({ seriesId: lesson.lessonSeriesId!, effectiveUntil: start.toISOString().slice(0, 10) });
      } catch (err) {
        setError(err instanceof ApiError ? (err.detail ?? err.title) : "Ders serisi sonlandırılamadı.");
        return;
      }
    }
    try {
      if (confirmAction === "absent") {
        await markAttendance.mutateAsync({ status: "Absent", note: "Takvimden öğrenci gelmedi olarak işaretlendi." });
        onUpdated("Ders, öğrenci gelmedi olarak tamamlandı.");
      } else if (confirmAction === "undo-makeup") {
        const result = await cancelLesson.mutateAsync({ lessonId: lesson.id, cancelledBy: "School", reason: "Telafi dersi geri alındı." });
        onUpdated(result.makeupCreditReturned
          ? "Telafi dersi kaldırıldı; telafi hakkı öğrenciye geri döndü, yeniden planlanabilir."
          : "Telafi dersi kaldırıldı.");
      } else {
        // Okul iptalinde telafi kararı AÇIKÇA gönderilir; "Telafisiz iptal" okul kaynaklı bir
        // iptalde de kredi doğurmamalı. Veli iptalinde karar sunucudaki 24 saat kuralınındır
        // (docs/10-decisions.md A2): eskiden her iptal "School" gittiği için bu kural hiç işlemiyordu.
        const byGuardian = confirmAction === "cancel-by-guardian";
        const withMakeup = confirmAction === "cancel-with-makeup";
        const result = await cancelLesson.mutateAsync({
          lessonId: lesson.id,
          cancelledBy: byGuardian ? "Guardian" : "School",
          reason: `${endsSeries ? "Ders serisi sonlandırıldı. " : ""}${byGuardian ? "Veli dersi iptal etti." : withMakeup ? "Takvimden telafi hakkıyla iptal edildi." : "Takvimden telafi hakkı verilmeden iptal edildi."}`,
          grantMakeupCredit: byGuardian ? undefined : withMakeup,
        });
        const seriesNote = endsSeries ? " Haftalık program sona erdi, sonraki haftalar kaldırıldı." : "";
        onUpdated((result.makeupCreditEarned ? "Ders iptal edildi ve öğrenciye telafi hakkı tanımlandı." : "Ders telafi hakkı verilmeden iptal edildi.") + seriesNote);
        if (result.makeupCreditEarned) {
          onPlanMakeup(lesson);
          return;
        }
      }
      onClose();
    } catch (err) {
      const detail = err instanceof ApiError ? (err.detail ?? err.title) : "İşlem tamamlanamadı.";
      setError(endsSeries ? `Haftalık program sona erdi ama bu ders iptal edilemedi: ${detail} "Yalnız bu dersi iptal et" ile yeniden dene.` : detail);
    }
  }

  // Yanlış girilen yoklama sonradan düzeltilir; sunucu düzeltmeyi audit'e yazar ve telafi
  // hakkını yeni duruma göre açar ya da geri alır (MarkAttendance.cs).
  async function handleCorrectAttendance(next: AttendanceStatus) {
    setError(null);
    try {
      await markAttendance.mutateAsync({ status: next });
      onUpdated(`Yoklama ${ATTENDANCE_LABELS[next]} olarak düzeltildi.`);
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? (err.detail ?? err.title) : "Yoklama düzeltilemedi.");
    }
  }

  const confirmPending = markAttendance.isPending || cancelLesson.isPending || endSeries.isPending;
  const offersSeriesCancel = confirmAction !== null && confirmAction !== "absent" && Boolean(lesson.lessonSeriesId);

  return (
    <div className="fixed inset-0 z-50 grid place-items-end p-0 sm:place-items-center sm:p-4" role="dialog" aria-modal="true" aria-label="Ders detayları">
      <button type="button" onClick={onClose} aria-label="Ders detay penceresini kapat" className="absolute inset-0 bg-[#2a1c14]/35 backdrop-blur-[2px]" />
      <section className="app-card relative z-10 flex max-h-[calc(100dvh-.75rem)] w-full max-w-md flex-col overflow-y-auto overscroll-contain rounded-b-none sm:max-h-[calc(100dvh-2rem)] sm:rounded-b-[1.35rem]">
        <div className="flex items-start justify-between gap-3 border-b border-[var(--line)] bg-[var(--surface-muted)] px-4 py-3">
          <div>
            <p className="text-micro text-[var(--brand-strong)]">Ders ayrıntısı</p>
            <h2 className="mt-1 flex flex-wrap items-center gap-2 font-serif text-xl font-bold">{lesson.studentName}<RsvpAlertBadge lesson={lesson} labeled /></h2>
            <p className="text-meta mt-1">{lesson.instrumentName} · {lesson.status === "Makeup" ? "Telafi dersi" : "Düzenli ders"}</p>
          </div>
          <button ref={closeButtonRef} type="button" onClick={onClose} className="icon-btn icon-btn-quiet shrink-0" aria-label="Kapat"><Icon name="close" className="h-4 w-4" /></button>
        </div>
        <dl className="grid gap-3 p-4 sm:grid-cols-2">
          <DetailItem label="Tarih" value={start.toLocaleDateString("tr-TR", { weekday: "long", day: "numeric", month: "long", year: "numeric" })} />
          <DetailItem label="Saat" value={`${formatTime(start)} – ${formatTime(end)}`} />
          <DetailItem label="Süre" value={`${duration} dakika`} />
          <DetailItem label="Öğretmen" value={lesson.teacherName} />
          <DetailItem label="Katılım" value={lesson.rsvpResponse === "Attending" ? "Geliyor" : lesson.rsvpResponse === "AttendingLate" ? "Geç kalacak" : lesson.rsvpResponse === "NotAttending" ? "Gelmiyor" : "Cevap bekleniyor"} />
          <DetailItem label="Durum" value={lesson.status === "Cancelled" ? "İptal edildi" : lesson.status === "Completed" ? `Tamamlandı${lesson.attendanceStatus ? ` · ${ATTENDANCE_LABELS[lesson.attendanceStatus]}` : ""}` : lesson.status === "Makeup" ? "Telafi" : "Planlandı"} />
        </dl>
        {editing ? (
          <form onSubmit={handleSave} className="border-t border-[var(--line)] bg-[var(--surface-muted)] px-4 py-3">
            <div className="grid gap-3 sm:grid-cols-2">
              {isAdmin && !isMakeupLesson && <label className="text-micro text-[var(--muted)]">Öğrenci<select value={studentId} onChange={(event) => { const nextStudentId = event.target.value; setStudentId(nextStudentId); setTeacherId(""); }} className="field mt-1 min-h-11 bg-white text-sm font-semibold" required><option value="">Öğrenci seç</option>{students?.filter((student) => student.status === "Active").map((student) => <option key={student.id} value={student.id}>{student.firstName} {student.lastName}</option>)}</select></label>}
              {isAdmin && <label className="text-micro text-[var(--muted)]">Öğretmen<select value={teacherId} onChange={(event) => setTeacherId(event.target.value)} className="field mt-1 min-h-11 bg-white text-sm font-semibold" required><option value="">Öğretmen seç</option>{eligibleTeachers.map((teacher) => <option key={teacher.id} value={teacher.id}>{teacher.firstName} {teacher.lastName}</option>)}</select></label>}
              <label className="text-micro text-[var(--muted)]">Yeni tarih<input type="date" value={dateValue} onChange={(event) => setDateValue(event.target.value)} className="field mt-1 min-h-11 bg-white text-sm font-semibold" required /></label>
              <label className="text-micro text-[var(--muted)]">Yeni saat<input type="time" value={timeValue} onChange={(event) => setTimeValue(event.target.value)} className="field mt-1 min-h-11 bg-white text-sm font-semibold" required /></label>
              <label className="text-micro text-[var(--muted)]">Süre (dk)<input type="number" inputMode="numeric" min={15} max={180} step={5} value={durationValue} onChange={(event) => setDurationValue(event.target.value)} className="field mt-1 min-h-11 bg-white text-sm font-semibold" required /></label>
            </div>
            <p className="mt-3 text-[.75rem] text-[var(--muted)]">{isMakeupLesson ? "Telafi dersi, telafi hakkının geçerli olduğu günlere taşınabilir. " : ""}{isAdmin ? "Öğretmen seçenekleri öğrencinin bu enstrümandaki aktif kurs kayıtlarından gelir. " : "Yalnızca bu dersin tarih, saat ve süresi değişir. "}Tüm değişiklikler çakışma ve yetki kontrolünden geçer.</p>
            {error && <p role="alert" className="mt-3 rounded-lg bg-[var(--danger-soft)] px-3 py-2 text-xs font-semibold text-[var(--danger-strong)]">{error}</p>}
            <div className="sticky bottom-0 z-10 -mx-5 mt-4 flex flex-wrap justify-end gap-2 border-t border-[var(--line)] bg-[var(--surface-muted)] px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
              <button type="button" onClick={() => { setEditing(false); setError(null); }} className="btn btn-quiet px-4 text-sm font-bold text-[var(--foreground)]">İptal</button>
              <button type="submit" disabled={updateLesson.isPending || !teacherId || !studentId} className="btn btn-primary px-4 text-sm font-bold disabled:cursor-wait disabled:opacity-60">{updateLesson.isPending ? "Kaydediliyor…" : "Değişiklikleri kaydet"}</button>
            </div>
          </form>
        ) : (
          <>
            {canCorrectAttendance && !confirmAction && (
              <div className="border-t border-[var(--line)] px-4 py-3">
                <p className="text-micro text-[var(--muted)]">Yoklamayı düzelt</p>
                <div className="mt-2 grid grid-cols-3 gap-2">
                  {(["Present", "Absent", "Excused"] as const).map((item) => {
                    const active = lesson.attendanceStatus === item;
                    return <button key={item} type="button" aria-pressed={active} disabled={active || markAttendance.isPending} onClick={() => void handleCorrectAttendance(item)} className={`pressable min-h-11 rounded-xl border px-2 text-xs font-bold ${active ? "border-[color:var(--brand)] bg-[var(--brand-soft)] text-[var(--brand-strong)]" : "border-[var(--line)] bg-white text-[var(--muted)]"}`}>{ATTENDANCE_LABELS[item]}</button>;
                  })}
                </div>
                <p className="text-meta mt-2">Mazeretli&apos;ye çevrilen derse 21 günlük telafi hakkı açılır; Mazeretli&apos;den çıkarsan kullanılmamış hak geri alınır.</p>
                {error && <p role="alert" className="mt-2 text-xs font-semibold text-[var(--danger-strong)]">{error}</p>}
              </div>
            )}
            {swapping && !confirmAction && (
              <SwapLessonPanel
                lesson={lesson}
                isAdmin={isAdmin}
                now={now}
                onSwapped={(message) => { onUpdated(message); onClose(); }}
                onCancel={() => setSwapping(false)}
              />
            )}
            {restoring && canRestore && (
              <RestoreLessonPanel
                lesson={lesson}
                onRestored={(message) => { onUpdated(message); onClose(); }}
                onCancel={() => setRestoring(false)}
              />
            )}
            {confirmAction && (
              <div className={`border-t border-[var(--line)] p-4 ${confirmAction === "absent" ? "bg-[var(--warning-soft)]" : "bg-[var(--danger-soft)]"}`}>
                <p className="text-sm font-bold">{confirmAction === "absent" ? "Öğrenci gelmedi olarak işaretlensin mi?" : confirmAction === "cancel-with-makeup" ? "Ders iptal edilip telafi hakkı tanımlansın mı?" : confirmAction === "cancel-by-guardian" ? "Ders veli iptali olarak kaydedilsin mi?" : confirmAction === "undo-makeup" ? "Telafi dersi geri alınsın mı?" : "Ders telafi hakkı verilmeden iptal edilsin mi?"}</p>
                <p className="text-meta mt-1">{confirmAction === "absent" ? "Ders tamamlandı sayılır ve yoklama Gelmedi olarak kaydedilir." : confirmAction === "cancel-with-makeup" ? "Bu ders iptal edilir; öğrenci için kullanılabilir bir telafi hakkı oluşturulur." : confirmAction === "cancel-by-guardian" ? guardianNoticeEnough ? "Derse 24 saatten fazla var: veli zamanında haber verdiği için telafi hakkı oluşur." : "Derse 24 saatten az kaldı: kurala göre telafi hakkı oluşmaz. Yine de telafi vermek istersen \"İptal et + telafi\"yi seç." : confirmAction === "undo-makeup" ? "Bu telafi dersi takvimden kalkar. Kullandığı telafi hakkı öğrenciye geri döner; doğru gün ve saate yeniden planlayabilirsin." : "Bu ders iptal edilir ve öğrenciye telafi hakkı TANIMLANMAZ. Tatil, yanlış açılmış ders ya da velinin telafi istemediği durumlar için."}</p>
                {offersSeriesCancel && <p className="text-meta mt-2">Bu ders haftalık bir programın parçası. Yalnız bu dersi ya da bu dersle birlikte tüm seriyi iptal edebilirsin: seri iptalinde program sona erer, sonraki haftaların dersleri kaldırılır ve bu gün/saat boşalır.</p>}
                {error && <p role="alert" className="mt-3 text-xs font-semibold text-[var(--danger-strong)]">{error}</p>}
                <div className="mt-3 flex flex-wrap justify-end gap-2">
                  <button type="button" onClick={() => { setConfirmAction(null); setError(null); }} disabled={confirmPending} className="btn btn-quiet">Vazgeç</button>
                  {offersSeriesCancel && <button type="button" onClick={() => handleConfirmedAction("series")} disabled={confirmPending} className="btn border border-[var(--danger)] bg-white text-[var(--danger-strong)]">{confirmPending ? "Kaydediliyor…" : "Tüm seriyi iptal et"}</button>}
                  <button type="button" onClick={() => handleConfirmedAction("single")} disabled={confirmPending} className={`btn ${confirmAction === "absent" ? "btn-primary" : "bg-[var(--danger)] text-white"}`}>{confirmPending ? "Kaydediliyor…" : offersSeriesCancel ? "Yalnız bu dersi iptal et" : "Onayla"}</button>
                </div>
              </div>
            )}
            {/* Mobilde 5-6 buton flex-wrap ile üç satıra taşıp içeriği örtüyordu: dar ekranda iki
                sütunlu ızgara, sm ve üstünde eski sağa yaslı sıra. */}
            <div className="sticky bottom-0 z-10 grid grid-cols-2 gap-2 border-t border-[var(--line)] bg-[var(--surface)] p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:flex sm:flex-wrap sm:justify-end">
              {canMarkAbsent && <button type="button" onClick={() => setConfirmAction("absent")} className="pressable min-h-11 w-full rounded-xl border border-[var(--line)] bg-white px-3 text-sm font-bold text-[var(--warning-strong)] sm:w-auto sm:px-4">Öğrenci gelmedi</button>}
              {canCancelWithMakeup && <button type="button" onClick={() => setConfirmAction("cancel-with-makeup")} className="pressable min-h-11 w-full rounded-xl border border-[var(--danger)] bg-white px-3 text-sm font-bold text-[var(--danger-strong)] sm:w-auto sm:px-4">İptal et + telafi</button>}
              {canCancelWithMakeup && <button type="button" onClick={() => setConfirmAction("cancel-by-guardian")} className="pressable min-h-11 w-full rounded-xl border border-[var(--line)] bg-white px-3 text-sm font-bold text-[var(--danger-strong)] sm:w-auto sm:px-4">Veli iptal etti</button>}
              {canCancelWithMakeup && <button type="button" onClick={() => setConfirmAction("cancel-without-makeup")} className="pressable min-h-11 w-full rounded-xl border border-[var(--line)] bg-white px-3 text-sm font-bold text-[var(--danger-strong)] sm:w-auto sm:px-4">Telafisiz iptal</button>}
              {canUndoMakeup && <button type="button" onClick={() => setConfirmAction("undo-makeup")} className="pressable min-h-11 w-full rounded-xl border border-[var(--danger)] bg-white px-3 text-sm font-bold text-[var(--danger-strong)] sm:w-auto sm:px-4">Telafiyi geri al</button>}
              {canRestore && !restoring && <button type="button" onClick={() => setRestoring(true)} className="pressable min-h-11 w-full rounded-xl border border-[var(--line)] bg-white px-3 text-sm font-bold text-[var(--brand-strong)] sm:w-auto sm:px-4">Dersi geri koy</button>}
              {canPlanMakeup && <button type="button" onClick={() => onPlanMakeup(lesson)} className="pressable inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[var(--brand)] px-3 text-sm font-bold text-white sm:w-auto sm:px-4"><Icon name="plus" className="h-4 w-4" />Telafi dersi ekle</button>}
              {canSwap && !swapping && <button type="button" onClick={() => { setSwapping(true); setConfirmAction(null); setError(null); }} className="pressable min-h-11 w-full rounded-xl border border-[var(--line)] bg-white px-3 text-sm font-bold text-[var(--brand-strong)] sm:w-auto sm:px-4">Yer değiştir</button>}
              {canEdit && <button type="button" onClick={() => setEditing(true)} className="pressable min-h-11 w-full rounded-xl border border-[var(--line)] bg-white px-3 text-sm font-bold text-[var(--brand-strong)] sm:w-auto sm:px-5">Düzenle</button>}
              <button type="button" onClick={onClose} className={`pressable min-h-11 w-full rounded-xl px-3 text-sm font-bold sm:w-auto sm:px-5 ${canPlanMakeup ? "border border-[var(--line)] bg-white text-[var(--foreground)]" : "bg-[var(--brand)] text-white"}`}>Kapat</button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}

function DetailItem({ label, value }: { label: string; value: string }) {
  return <div className="rounded-xl border border-[var(--line)] bg-white px-3 py-2.5"><dt className="text-micro text-[var(--muted)]">{label}</dt><dd className="mt-1 text-sm font-semibold">{value}</dd></div>;
}
