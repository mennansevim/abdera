"use client";

import { useMemo, useState } from "react";
import { Icon } from "@/components/icons";
import { LESSON_RATINGS } from "@/components/quick-note-bar";
import { Segmented, TONE_BADGE, type Tone } from "@/components/ui";
import type { ProgressEntry } from "@/lib/progress";
import { useSessionState } from "@/lib/use-session-state";
import { DeleteNoteButton, ParentCommentEditor } from "./entry-actions";
import { difficultyLabel, formatTime } from "./format";
import { DifficultyDots } from "./pieces-card";

const ENTRY_DATE_FORMATTER = new Intl.DateTimeFormat("tr-TR", { day: "numeric", month: "long", weekday: "short" });
// Mobilde uzun bir akışı tek seferde döşemek yerine son kayıtlarla açılır; eskiler istenince gelir.
const TIMELINE_PAGE_SIZE = 8;
const RATING_TONE: Record<(typeof LESSON_RATINGS)[number]["tone"], Tone> = { up: "success", flat: "muted", down: "danger" };

type TimelineKind = "all" | "pieces" | "homework";
type TimelineFilters = { teacherFilter: string; instrumentFilter: string; difficultyFilter: string; lastWorkedFrom: string };

// "Eserler" bir repertuvar görünümüdür: her eser, en son çalışıldığı kayıtla bir kez listelenir
// (kayıtlar yeniden eskiye sıralı geldiği için ilk görülen en yenisidir). "Ödevler" ödev veya
// sonraki hedef yazılmış kayıtlardır.
function filterTimeline(entries: ProgressEntry[], kind: TimelineKind, filters: TimelineFilters) {
  const matching = entries.filter((entry) =>
    (filters.teacherFilter === "all" || entry.teacherId === filters.teacherFilter) &&
    (filters.instrumentFilter === "all" || entry.instrumentId === filters.instrumentFilter) &&
    (filters.difficultyFilter === "all" || entry.pieceDifficulty === Number(filters.difficultyFilter)) &&
    (!filters.lastWorkedFrom || new Date(entry.lessonStartAt) >= new Date(`${filters.lastWorkedFrom}T00:00:00`)));
  if (kind === "homework") return matching.filter((entry) => !!entry.homework || !!entry.nextGoal);
  if (kind !== "pieces") return matching;
  const seen = new Set<string>();
  return matching.filter((entry) => {
    const key = entry.pieceTitle?.trim().toLocaleLowerCase("tr-TR");
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// Akışın görünümü (kayıt türü + filtreler) oturum boyunca hatırlanır. Hook sayfada çağrılır:
// öğrenci değişince Timeline `key` ile sıfırlanır ve kayıt türünü "Tümü"ne sayfa döndürür.
export function useTimelineView(entries: ProgressEntry[]) {
  const [kind, setKind] = useSessionState<TimelineKind>("abdera:progress:timeline", "all");
  const [teacherFilter, setTeacherFilter] = useSessionState("abdera:progress:teacher", "all");
  const [instrumentFilter, setInstrumentFilter] = useSessionState("abdera:progress:instrument", "all");
  const [difficultyFilter, setDifficultyFilter] = useSessionState("abdera:progress:difficulty", "all");
  const [lastWorkedFrom, setLastWorkedFrom] = useSessionState("abdera:progress:worked-from", "");
  const filters = useMemo(() => ({ teacherFilter, instrumentFilter, difficultyFilter, lastWorkedFrom }), [difficultyFilter, instrumentFilter, lastWorkedFrom, teacherFilter]);
  // Sekmelerdeki sayılar: hemen her kayıtta hem eser hem ödev olduğu için sayısız sekmeler
  // aynı listeyi gösteriyormuş gibi görünüyordu ("butonlar işlevsiz").
  const byKind = useMemo(() => ({
    all: filterTimeline(entries, "all", filters),
    pieces: filterTimeline(entries, "pieces", filters),
    homework: filterTimeline(entries, "homework", filters),
  }), [entries, filters]);

  function clearFilters() {
    setTeacherFilter("all");
    setInstrumentFilter("all");
    setDifficultyFilter("all");
    setLastWorkedFrom("");
  }

  return {
    kind, setKind, filters, byKind, entries: byKind[kind], clearFilters,
    activeFilterCount: [teacherFilter !== "all", instrumentFilter !== "all", difficultyFilter !== "all", !!lastWorkedFrom].filter(Boolean).length,
    setTeacherFilter, setInstrumentFilter, setDifficultyFilter, setLastWorkedFrom,
  };
}

export type TimelineView = ReturnType<typeof useTimelineView>;

export function Timeline({ view, allEntries, isLoading, isError, isFetching, onRetry, studentId, canWrite, onAdd, className = "" }: {
  view: TimelineView;
  allEntries: ProgressEntry[];
  isLoading: boolean;
  isError: boolean;
  isFetching: boolean;
  onRetry: () => void;
  studentId: string;
  canWrite: boolean;
  onAdd?: () => void;
  className?: string;
}) {
  const [visibleCount, setVisibleCount] = useState(TIMELINE_PAGE_SIZE);
  // Ek filtreler ancak istenince açılır; kapalıyken de etkin filtre sayısı butondaki rozette
  // görünür, böylece "liste neden kısa" sorusu cevapsız kalmaz.
  const [showFilters, setShowFilters] = useState(false);
  const { entries, activeFilterCount } = view;
  const kinds: Array<[TimelineKind, string]> = [["all", "Tümü"], ["pieces", "Eserler"], ["homework", "Ödevler"]];
  const visibleEntries = entries.slice(0, visibleCount);

  return (
    <section className={`app-card min-w-0 overflow-hidden ${className}`} aria-label="Ders kayıtları">
      <div className="border-b border-[var(--line)] px-4 py-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-title">Ders kayıtları</h2>
          <div className="flex min-w-0 items-center gap-2">
            <Segmented<TimelineKind>
              label="Kayıt türü"
              value={view.kind}
              onChange={(value) => { view.setKind(value); setVisibleCount(TIMELINE_PAGE_SIZE); }}
              options={kinds.map(([value, label]) => ({ value, label: <>{label} <span className="font-semibold opacity-70">{view.byKind[value].length}</span></> }))}
            />
            <button
              type="button"
              onClick={() => setShowFilters((value) => !value)}
              aria-expanded={showFilters}
              aria-label={activeFilterCount ? `Filtreler (${activeFilterCount} etkin)` : "Filtreler"}
              className={`icon-btn icon-btn-quiet relative ${showFilters || activeFilterCount ? "border-[var(--brand)] text-[var(--brand-strong)]" : ""}`}
            >
              <Icon name="filter" className="h-4 w-4" />
              {activeFilterCount > 0 && <span className="absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full bg-[var(--brand-strong)] px-1 text-[.6875rem] font-bold text-white">{activeFilterCount}</span>}
            </button>
          </div>
        </div>
        {showFilters && <RepertoireFilters entries={allEntries} view={view} />}
      </div>

      {isLoading && <div className="space-y-3 p-4">{Array.from({ length: 3 }, (_, index) => <div key={index} className="skeleton h-24 rounded-xl" />)}</div>}
      {!isLoading && isError && (
        <div className="grid min-h-56 place-items-center p-8 text-center">
          <div>
            <p className="text-sm font-bold">Gelişim kayıtları yüklenemedi</p>
            <p className="text-meta mt-1">Bağlantıyı kontrol edip yeniden deneyebilirsin.</p>
            <button type="button" onClick={onRetry} disabled={isFetching} className="btn btn-quiet mt-3 disabled:opacity-50">{isFetching ? "Yükleniyor…" : "Tekrar dene"}</button>
          </div>
        </div>
      )}
      {!isLoading && !isError && !entries.length && (
        <div className="grid min-h-56 place-items-center p-8 text-center">
          <div>
            <span className="mx-auto grid h-11 w-11 place-items-center rounded-2xl bg-[var(--surface-muted)] text-[var(--brand)]"><Icon name="note" className="h-5 w-5" /></span>
            {allEntries.length ? (
              <>
                <p className="mt-4 text-sm font-bold">Bu filtrede kayıt yok</p>
                <button type="button" onClick={() => { view.setKind("all"); view.clearFilters(); }} className="btn btn-quiet mt-3">Filtreleri temizle</button>
              </>
            ) : (
              <>
                <p className="mt-4 text-sm font-bold">Henüz ders kaydı yok</p>
                <p className="mt-1 max-w-sm text-xs text-[var(--muted)]">İlk ders notu eklendiğinde akış ve özet burada oluşur.</p>
                {onAdd && <button type="button" onClick={onAdd} className="btn btn-primary mt-4"><Icon name="plus" className="h-4 w-4" /> İlk notu ekle</button>}
              </>
            )}
          </div>
        </div>
      )}
      {!isLoading && !isError && entries.length > 0 && (
        <>
          <div className="divide-y divide-[var(--line)]">
            {visibleEntries.map((entry, index) => <TimelineEntry key={entry.id} entry={entry} newer={visibleEntries[index - 1]} studentId={studentId} canWrite={canWrite} />)}
          </div>
          {entries.length > visibleCount && (
            <div className="border-t border-[var(--line)] p-3">
              <button type="button" onClick={() => setVisibleCount((count) => count + TIMELINE_PAGE_SIZE)} className="btn btn-quiet w-full">
                Daha eski kayıtlar ({entries.length - visibleCount})
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function RepertoireFilters({ entries, view }: { entries: ProgressEntry[]; view: TimelineView }) {
  const { filters } = view;
  const teachers = Array.from(new Map(entries.map((entry) => [entry.teacherId, entry.teacherName])).entries());
  const instruments = Array.from(new Map(entries.map((entry) => [entry.instrumentId, entry.instrumentName])).entries());
  const labelClass = "text-xs font-semibold text-[var(--muted)]";
  return (
    <div className="mt-3 grid grid-cols-2 gap-2.5 lg:grid-cols-4" aria-label="Repertuvar filtreleri">
      <label className={labelClass}>Öğretmen<select value={filters.teacherFilter} onChange={(event) => view.setTeacherFilter(event.target.value)} className="field mt-1 text-sm"><option value="all">Tümü</option>{teachers.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
      <label className={labelClass}>Enstrüman<select value={filters.instrumentFilter} onChange={(event) => view.setInstrumentFilter(event.target.value)} className="field mt-1 text-sm"><option value="all">Tümü</option>{instruments.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
      <label className={labelClass}>Zorluk<select value={filters.difficultyFilter} onChange={(event) => view.setDifficultyFilter(event.target.value)} className="field mt-1 text-sm"><option value="all">Tümü</option>{[1, 2, 3, 4, 5].map((level) => <option key={level} value={level}>{level}/5 · {difficultyLabel(level)}</option>)}</select></label>
      <label className={labelClass}>Şu tarihten beri<input type="date" value={filters.lastWorkedFrom} onChange={(event) => view.setLastWorkedFrom(event.target.value)} className="field mt-1 text-sm" /></label>
      {view.activeFilterCount > 0 && <button type="button" onClick={view.clearFilters} className="col-span-2 min-h-11 justify-self-start px-1 text-xs font-bold text-[var(--brand-strong)] underline lg:col-span-4">Filtreleri temizle</button>}
    </div>
  );
}

// Tek bir ders kaydı. Önceki sürümde tarih sol sütunda, ödev ve hedef ayrı renkli kutularda,
// eser ayrı bir şeritte duruyordu; telefonda her kayıt neredeyse bir ekran boyu oluyordu.
// Artık: tarih/ders tek satır başlık, eser tek satır, not düz metin, ödev/hedef ince bir sol
// çizgiyle etiketli satırlar. Bir önceki (daha yeni) kayıtla birebir aynı ödev/hedef tekrar
// yazılmaz - öğretmenler aynı ödevi haftalarca taşıyabiliyor ve akış aynı cümlelerle doluyordu.
function TimelineEntry({ entry, newer, studentId, canWrite }: { entry: ProgressEntry; newer?: ProgressEntry; studentId: string; canWrite: boolean }) {
  const homework = entry.homework && entry.homework !== newer?.homework ? entry.homework : null;
  const nextGoal = entry.nextGoal && entry.nextGoal !== newer?.nextGoal ? entry.nextGoal : null;
  const sameHomework = !!entry.homework && !homework;
  const sameGoal = !!entry.nextGoal && !nextGoal;
  const carriedOver = sameHomework && sameGoal ? "Aynı ödev ve hedef sonraki derste de sürdü." : sameHomework ? "Aynı ödev sonraki derste de sürdü." : sameGoal ? "Aynı hedef sonraki derste de sürdü." : null;
  const rating = LESSON_RATINGS.find((item) => item.value === entry.rating);
  return (
    <article className="p-4">
      <header className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <h3 className="text-sm font-bold">
          {ENTRY_DATE_FORMATTER.format(new Date(entry.lessonStartAt))}
          <span className="font-medium text-[var(--muted)]"> · {entry.instrumentName}</span>
          {rating && <span className={`ml-2 inline-flex rounded-full px-2 py-0.5 text-[.72rem] font-bold ${TONE_BADGE[RATING_TONE[rating.tone]]}`}>{rating.label}</span>}
        </h3>
        <p className="text-xs text-[var(--muted)]">{entry.teacherName} · {formatTime(entry.lessonStartAt)}</p>
      </header>

      {entry.pieceTitle && (
        <p className="mt-2 flex items-center gap-2 text-sm">
          <Icon name="music" className="h-4 w-4 shrink-0 text-[var(--brand)]" />
          <span className="min-w-0 flex-1 truncate font-semibold">{entry.pieceTitle}</span>
          <DifficultyDots value={entry.pieceDifficulty} />
        </p>
      )}

      {entry.note && <p className="mt-2 whitespace-pre-line text-sm leading-relaxed">{entry.note}</p>}
      {entry.practiced && <p className="mt-1.5 text-xs leading-relaxed text-[var(--muted)]"><span className="font-bold">Çalışıldı:</span> {entry.practiced}</p>}

      {(homework || nextGoal) && (
        <dl className="mt-3 space-y-1.5 border-l-2 border-[var(--line)] pl-3 text-sm leading-relaxed">
          {homework && <div><dt className="inline font-bold text-[var(--warning-strong)]">Ödev: </dt><dd className="inline">{homework}</dd></div>}
          {nextGoal && <div><dt className="inline font-bold text-[var(--success-strong)]">Hedef: </dt><dd className="inline">{nextGoal}</dd></div>}
        </dl>
      )}
      {carriedOver && <p className="mt-2 text-xs text-[var(--muted)]">{carriedOver}</p>}

      {canWrite && <ParentCommentEditor entry={entry} studentId={studentId} />}
      {canWrite && <DeleteNoteButton entry={entry} studentId={studentId} />}
    </article>
  );
}
