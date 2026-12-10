"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { Icon } from "@/components/icons";
import { LESSON_RATINGS } from "@/components/quick-note-bar";
import { useProgressSummaries, useStudentGrowth, type GrowthPoint, type GrowthTrack, type ProgressPeriodSummary, type StudentGrowth } from "@/lib/progress";

// Gelişim günlüğünün en üstü (docs/10-decisions.md AS): bölgeli gelişim çizgisi + küçük
// ayrıntılar, altında 4 haftalık yapay zekâ yorumları. Kullanıcı isteği: "iki ayrı gelişim
// ekranı olmasın, en üstte grafik ve ufak detaylar görünsün; her yapay zeka yorumunu 4 haftalık
// paletlerde gösterebilelim." Hesap sunucuda (GrowthTrack); burada yalnızca çizim var.
//
// Çizgi bir ortalama değil birikimdir: İyi/Çok iyi ders yukarı taşır, Standart düz bırakır,
// Eksik/Zayıf aşağı indirir; gelmediği, mazeretli ya da derecesiz ders boş halkadır.

// Çok uzun geçmişte grafik okunmaz hale gelmesin: son N ders çizilir, çizgi o dersten önceki
// puandan başlar.
const VISIBLE_POINTS = 24;
const MONTHS = ["Oca", "Şub", "Mar", "Nis", "May", "Haz", "Tem", "Ağu", "Eyl", "Eki", "Kas", "Ara"];
const LONG_DATE = new Intl.DateTimeFormat("tr-TR", { day: "numeric", month: "long" });
const SHORT_DATE = new Intl.DateTimeFormat("tr-TR", { day: "numeric", month: "short" });

const fmt = (value: number) => (Math.round(value * 10) / 10).toLocaleString("tr-TR", { maximumFractionDigits: 1 });
const signed = (value: number) => (Math.abs(value) < 0.05 ? "±0" : `${value > 0 ? "+" : "−"}${fmt(Math.abs(value))}`);

function zoneOf(score: number, growth: StudentGrowth) {
  if (score >= growth.takdirScore) return { label: "Takdir", dot: "bg-[var(--warning)]" };
  if (score >= growth.tesekkurScore) return { label: "Teşekkür", dot: "bg-[var(--brand)]" };
  return { label: "Gelişiyor", dot: "bg-[var(--muted)]" };
}

function ratingInfo(point: GrowthPoint) {
  if (point.kind === "Absent") return { label: "Gelmedi", glyph: "○", tone: "none" as const };
  if (point.kind === "Excused") return { label: "Mazeretli", glyph: "○", tone: "none" as const };
  const rating = LESSON_RATINGS.find((item) => item.value === point.rating);
  if (!rating) return { label: "Derecesiz", glyph: "○", tone: "none" as const };
  return { label: rating.label, glyph: rating.glyph, tone: rating.tone };
}

const TONE_TEXT = { up: "text-[var(--success-strong)]", down: "text-[var(--danger)]", flat: "text-[var(--muted)]", none: "text-[var(--muted)]" };
const TONE_BG = { up: "bg-[var(--success-soft)]", down: "bg-[var(--danger-soft)]", flat: "bg-[var(--surface-muted)]", none: "bg-white ring-1 ring-inset ring-[var(--line)]" };

export function ProgressOverview({ studentId }: { studentId: string }) {
  const { data: growth, isLoading, isError, isFetching, refetch } = useStudentGrowth(studentId);
  const [instrumentId, setInstrumentId] = useState<string | null>(null);
  const track = growth?.tracks.find((item) => item.instrumentId === instrumentId) ?? growth?.tracks[0];

  return (
    <div className="space-y-3">
      {isLoading ? (
        <div className="skeleton h-[22rem] rounded-[1.35rem]" />
      ) : isError || !growth ? (
        <div className="flex items-center justify-between gap-3 rounded-[1.35rem] bg-[var(--danger-soft)] p-4">
          <p className="text-sm font-bold text-[var(--danger-strong)]">Gelişim çizgisi yüklenemedi</p>
          <button type="button" onClick={() => void refetch()} disabled={isFetching} className="btn btn-quiet disabled:opacity-50">{isFetching ? "Yükleniyor…" : "Tekrar dene"}</button>
        </div>
      ) : !track || !track.points.length ? (
        <section className="app-card p-4" aria-label="Gelişim çizgisi">
          <p className="text-title">Gelişim çizgisi</p>
          <p className="mt-1 text-sm text-[var(--muted)]">İlk dersler işlenip ders notunda &quot;Bu ders nasıldı?&quot; seçildikçe çizgi burada oluşur. Herkes 50&apos;den başlar; takdir eşiği {growth.takdirScore}.</p>
        </section>
      ) : (
        <GrowthCard key={`${studentId}-${track.instrumentId}`} growth={growth} track={track} tracks={growth.tracks} onTrack={setInstrumentId} />
      )}
      <AiPeriodPanels studentId={studentId} points={track?.points ?? []} />
    </div>
  );
}

function GrowthCard({ growth, track, tracks, onTrack }: { growth: StudentGrowth; track: GrowthTrack; tracks: GrowthTrack[]; onTrack: (id: string) => void }) {
  const firstVisible = Math.max(0, track.points.length - VISIBLE_POINTS);
  const points = track.points.slice(firstVisible);
  const startScore = firstVisible === 0 ? growth.startScore : points[0].score - points[0].delta;
  const [selected, setSelected] = useState(points.length - 1);
  const point = points[Math.min(selected, points.length - 1)];
  const zone = zoneOf(track.score, growth);
  const atTakdir = track.score >= growth.takdirScore;
  let streak = 0;
  for (let index = track.points.length - 1; index >= 0 && track.points[index].score >= growth.takdirScore; index--) streak++;
  const recent = track.points.filter((item) => item.kind === "Rated").slice(-4);
  const info = ratingInfo(point);

  return (
    <section className="app-card overflow-hidden" aria-labelledby="growth-title">
      <div className="grid gap-4 p-4 lg:grid-cols-[minmax(0,1fr)_17rem]">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="growth-title" className="text-title">Gelişim çizgisi</h2>
            {tracks.length > 1 && (
              <div role="tablist" aria-label="Enstrüman" className="flex flex-wrap gap-1">
                {tracks.map((item) => (
                  <button key={item.instrumentId} type="button" role="tab" aria-selected={item.instrumentId === track.instrumentId} onClick={() => onTrack(item.instrumentId)}
                    className={`pressable min-h-9 rounded-full px-3 text-xs font-bold ${item.instrumentId === track.instrumentId ? "bg-[var(--foreground)] text-white" : "border border-[var(--line)] bg-white text-[var(--muted)]"}`}>
                    {item.instrumentName}
                  </button>
                ))}
              </div>
            )}
          </div>
          <BandLegend growth={growth} />
          <GrowthChart growth={growth} points={points} startScore={startScore} selected={Math.min(selected, points.length - 1)} onSelect={setSelected} />
          <div className="mt-2 flex items-center gap-3 rounded-2xl bg-[var(--background)] p-3" aria-live="polite">
            <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-full text-sm font-extrabold ${TONE_BG[info.tone]} ${TONE_TEXT[info.tone]}`}>{info.glyph}</span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold">{info.label}{point.ratingInferred ? " · nottan çıkarıldı" : ""} · {LONG_DATE.format(new Date(point.startAt))}</p>
              <p className="truncate text-xs text-[var(--muted)]">{point.note ? `“${point.note}”` : point.kind === "Rated" ? "Not metni yok" : "Hesaba girmez, çizgi yerinde kalır"}</p>
            </div>
            <span className={`shrink-0 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-extrabold ${point.kind === "Rated" ? TONE_BG[point.delta > 0.05 ? "up" : point.delta < -0.05 ? "down" : "flat"] : "bg-[var(--surface-muted)]"}`}>
              {point.kind === "Rated" ? `${signed(point.delta)} → ${fmt(point.score)}` : "—"}
            </span>
          </div>
        </div>

        <aside className="grid content-start gap-3" aria-label="Gelişim özeti">
          <div className={`relative overflow-hidden rounded-2xl p-4 ${atTakdir ? "bg-[var(--warning-soft)]" : "bg-[var(--surface-muted)]"}`}>
            <span aria-hidden className={`absolute -right-10 -top-12 h-32 w-32 rounded-full ${atTakdir ? "bg-[#f6d77e]/70" : "bg-[var(--brand-soft)]"}`} />
            <div className="relative">
              <p className="text-xs font-bold text-[var(--muted)]">{track.instrumentName}</p>
              <div className="mt-1 flex flex-wrap items-end gap-2">
                <span className="text-5xl font-extrabold leading-none tracking-tight">{fmt(track.score)}</span>
                <span className="mb-1 inline-flex items-center gap-1.5 rounded-full bg-white px-2.5 py-1 text-xs font-extrabold"><span aria-hidden className={`h-2 w-2 rounded-full ${zone.dot}`} />{zone.label}</span>
              </div>
              <p className="mt-2 text-xs leading-relaxed">
                {atTakdir
                  ? `${streak} derstir takdir bandında.`
                  : `Takdire ${track.lessonsToTakdirGood} İyi ya da ${track.lessonsToTakdirExcellent} Çok iyi ders kaldı.`}
              </p>
              <div className="relative mt-3 h-2 rounded-full bg-white" aria-hidden>
                <span className="absolute inset-y-0 left-0 rounded-full bg-[var(--foreground)]" style={{ width: `${track.score}%` }} />
                <span className="absolute -inset-y-1 w-0.5 bg-[var(--warning)]" style={{ left: `${growth.takdirScore}%` }} />
              </div>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-2xl bg-[var(--brand-soft)]/60 p-3">
              <p className="text-[.75rem] font-bold text-[var(--muted)]">Son 4 ders</p>
              <p className="mt-1 text-base font-extrabold tracking-wide">
                {recent.length ? recent.map((item) => { const r = ratingInfo(item); return <span key={item.lessonId} className={`${TONE_TEXT[r.tone]} mr-1`} title={r.label}>{r.glyph}</span>; }) : "—"}
              </p>
            </div>
            <div className="rounded-2xl bg-[var(--success-soft)] p-3">
              <p className="text-[.75rem] font-bold text-[var(--muted)]">Son 4 hafta</p>
              <p className="mt-1 text-base font-extrabold tabular-nums">{signed(sumSince(track.points, 28))}</p>
            </div>
          </div>
        </aside>
      </div>
    </section>
  );
}

function sumSince(points: GrowthPoint[], days: number) {
  const from = Date.now() - days * 86_400_000;
  return points.filter((point) => new Date(point.startAt).getTime() >= from).reduce((total, point) => total + point.delta, 0);
}

function BandLegend({ growth }: { growth: StudentGrowth }) {
  return (
    <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[.75rem] font-semibold text-[var(--muted)]">
      <span className="inline-flex items-center gap-1.5"><i aria-hidden className="h-3 w-3 rounded bg-[var(--warning-soft)] ring-1 ring-inset ring-[var(--warning)]" />Takdir {growth.takdirScore}+</span>
      <span className="inline-flex items-center gap-1.5"><i aria-hidden className="h-3 w-3 rounded bg-[#fdf1e4] ring-1 ring-inset ring-[var(--line)]" />Teşekkür {growth.tesekkurScore}+</span>
      <span className="inline-flex items-center gap-1.5"><i aria-hidden className="h-3 w-3 rounded bg-[#fffaf4] ring-1 ring-inset ring-[var(--line)]" />Gelişiyor</span>
      <span className="inline-flex items-center gap-1.5"><i aria-hidden className="h-3 w-3 rounded-full ring-2 ring-inset ring-[var(--muted)]" />Hesaba girmeyen ders</span>
    </p>
  );
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

// Fritsch–Carlson monoton kübik: eşit ardışık puanlarda (Standart ders) eğri düz kalır, aşım yapmaz.
function monotonePath(points: [number, number][]) {
  const n = points.length;
  if (n < 2) return n ? `M${points[0][0]},${points[0][1]}` : "";
  const dx: number[] = [], slope: number[] = [], tangent: number[] = [];
  for (let i = 0; i < n - 1; i++) { dx[i] = points[i + 1][0] - points[i][0]; slope[i] = (points[i + 1][1] - points[i][1]) / dx[i]; }
  tangent[0] = slope[0]; tangent[n - 1] = slope[n - 2];
  for (let i = 1; i < n - 1; i++) tangent[i] = slope[i - 1] * slope[i] <= 0 ? 0 : 3 * (dx[i - 1] + dx[i]) / ((2 * dx[i] + dx[i - 1]) / slope[i - 1] + (dx[i] + 2 * dx[i - 1]) / slope[i]);
  let d = `M${points[0][0]},${points[0][1]}`;
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3;
    d += `C${points[i][0] + h},${points[i][1] + tangent[i] * h} ${points[i + 1][0] - h},${points[i + 1][1] - tangent[i + 1] * h} ${points[i + 1][0]},${points[i + 1][1]}`;
  }
  return d;
}

function GrowthChart({ growth, points, startScore, selected, onSelect }: { growth: StudentGrowth; points: GrowthPoint[]; startScore: number; selected: number; onSelect: (index: number) => void }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const height = width < 520 ? 250 : 300;
  const narrow = width < 520;
  const left = narrow ? 26 : 34, right = narrow ? 18 : 22, top = 40, bottom = 26;
  const plotWidth = Math.max(0, width - left - right);
  const step = plotWidth / points.length;
  const low = Math.min(40, Math.floor((Math.min(startScore, ...points.map((item) => item.score)) - 6) / 10) * 10);
  const x = (index: number) => left + index * step;
  const y = (value: number) => top + (100 - value) * (height - top - bottom) / (100 - low);
  const line: [number, number][] = [[x(0), y(startScore)], ...points.map((item, index) => [x(index + 1), y(item.score)] as [number, number])];
  const path = monotonePath(line);
  const current = points[selected];
  const currentX = x(selected + 1), currentY = y(current.score);
  const info = ratingInfo(current);
  const pillText = `${info.glyph} ${info.label}${current.kind === "Rated" ? `  ${signed(current.delta)}` : ""}`;
  const pillWidth = pillText.length * 7 + 22;
  const pillX = Math.max(left, Math.min(left + plotWidth - pillWidth, currentX - pillWidth / 2));
  const pillY = Math.max(4, currentY - 46);
  const columnWidth = Math.min(step * 0.84, 34);
  const ticks = useMemo(() => {
    const result: { x: number; label: string }[] = [];
    let lastMonth = -1, lastX = -99;
    points.forEach((item, index) => {
      const month = new Date(item.startAt).getMonth();
      if (month === lastMonth) return;
      lastMonth = month;
      if (x(index + 1) - lastX < 34) return;
      result.push({ x: x(index + 1), label: MONTHS[month] });
      lastX = x(index + 1);
    });
    return result;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- x yalnızca genişlik ve nokta sayısına bağlı
  }, [points, width]);

  function pick(event: PointerEvent<SVGSVGElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    const index = Math.round((event.clientX - box.left - left) / step) - 1;
    onSelect(Math.max(0, Math.min(points.length - 1, index)));
  }

  function onKey(event: KeyboardEvent<SVGSVGElement>) {
    if (event.key === "ArrowLeft") { event.preventDefault(); onSelect(Math.max(0, selected - 1)); }
    if (event.key === "ArrowRight") { event.preventDefault(); onSelect(Math.min(points.length - 1, selected + 1)); }
  }

  const grid: number[] = [];
  for (let value = 100; value >= low; value -= narrow ? 20 : 10) grid.push(value);

  return (
    <div ref={ref} className="relative mt-2" style={{ height }}>
      {width > 0 && (
        <svg width={width} height={height} className="absolute inset-0 cursor-pointer touch-pan-y overflow-visible outline-none focus-visible:rounded-xl focus-visible:ring-2 focus-visible:ring-[var(--brand)]"
          role="img" tabIndex={0} aria-label={`Gelişim çizgisi, şu an ${fmt(points.at(-1)!.score)}. Ok tuşlarıyla dersler arasında gezin.`}
          onPointerDown={pick} onKeyDown={onKey}>
          <defs><clipPath id="growth-takdir"><rect x={0} y={0} width={width} height={y(growth.takdirScore)} /></clipPath></defs>
          <rect x={left} y={y(100)} width={plotWidth} height={y(growth.takdirScore) - y(100)} rx={10} fill="var(--warning-soft)" />
          <rect x={left} y={y(growth.takdirScore)} width={plotWidth} height={y(growth.tesekkurScore) - y(growth.takdirScore)} fill="#fdf1e4" />
          <rect x={left} y={y(growth.tesekkurScore)} width={plotWidth} height={y(low) - y(growth.tesekkurScore)} fill="#fffaf4" />
          {grid.map((value) => <text key={value} x={left - 7} y={y(value) + 4} textAnchor="end" fontSize={12} fill="var(--muted)">{value}</text>)}
          {ticks.map((tick) => <text key={tick.x} x={tick.x} y={height - 7} textAnchor="middle" fontSize={12} fill="var(--muted)">{tick.label}</text>)}
          <rect x={currentX - columnWidth / 2} y={y(100)} width={columnWidth} height={y(low) - y(100)} rx={columnWidth / 2} fill="var(--brand)" opacity={0.12} />
          <line x1={left} x2={left + plotWidth} y1={y(growth.takdirScore)} y2={y(growth.takdirScore)} stroke="var(--warning)" strokeWidth={2} strokeDasharray="7 5" />
          <path d={path} fill="none" stroke="var(--brand)" strokeWidth={3} strokeLinecap="round" />
          <path d={path} fill="none" stroke="var(--warning)" strokeWidth={3.5} strokeLinecap="round" clipPath="url(#growth-takdir)" />
          <circle cx={x(0)} cy={y(startScore)} r={3.5} fill="var(--muted)" />
          {points.map((item, index) => index === selected ? null : item.kind === "Rated"
            ? <circle key={item.lessonId} cx={x(index + 1)} cy={y(item.score)} r={3} fill={item.score >= growth.takdirScore ? "var(--warning)" : "var(--brand)"} stroke="white" strokeWidth={1.5} />
            : <circle key={item.lessonId} cx={x(index + 1)} cy={y(item.score)} r={3.5} fill="white" stroke="var(--muted)" strokeWidth={1.8} />)}
          <circle cx={currentX} cy={currentY} r={7.5} fill={current.kind !== "Rated" ? "white" : current.score >= growth.takdirScore ? "var(--warning)" : "var(--brand)"} stroke={current.kind !== "Rated" ? "var(--muted)" : "white"} strokeWidth={3} />
          <rect x={pillX} y={pillY} width={pillWidth} height={28} rx={14} fill="var(--foreground)" />
          <text x={pillX + pillWidth / 2} y={pillY + 18.5} textAnchor="middle" fontSize={13} fontWeight={700} fill="white">{pillText}</text>
        </svg>
      )}
    </div>
  );
}

// "4 haftalık paletler": her dönemin yapay zekâ yorumu kendi kartında, en yeni solda. Yorum
// dönem bitince bir kez üretilir; süren dönem "4 hafta dolunca" der. Yorum yalnızca okul
// ekibine gösterilir - ham öğretmen notlarından türediği için veli portalına gitmez.
function AiPeriodPanels({ studentId, points }: { studentId: string; points: GrowthPoint[] }) {
  const { data, isLoading, isError, isFetching, refetch } = useProgressSummaries(studentId);
  const scroller = useRef<HTMLDivElement>(null);
  if (!isLoading && !isError && !data?.periods.length) return null;

  function scrollBy(direction: 1 | -1) {
    const element = scroller.current;
    if (!element) return;
    element.scrollBy({ left: direction * element.clientWidth * 0.8, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }

  return (
    <section className="app-card p-4" aria-labelledby="ai-periods-title" aria-busy={isLoading}>
      <div className="flex items-center justify-between gap-2">
        <h2 id="ai-periods-title" className="flex items-center gap-1.5 text-title"><Icon name="sparkles" className="h-4 w-4 text-[var(--brand-strong)]" />Yapay zekâ yorumları <span className="text-xs font-semibold text-[var(--muted)]">· 4 haftalık</span></h2>
        {(data?.periods.length ?? 0) > 1 && (
          <div className="flex gap-1">
            <button type="button" onClick={() => scrollBy(-1)} aria-label="Daha yeni dönemler" className="icon-btn icon-btn-quiet">‹</button>
            <button type="button" onClick={() => scrollBy(1)} aria-label="Daha eski dönemler" className="icon-btn icon-btn-quiet">›</button>
          </div>
        )}
      </div>
      {isLoading ? (
        <div className="mt-3 grid gap-3 sm:grid-cols-2"><div className="skeleton h-36 rounded-2xl" /><div className="skeleton hidden h-36 rounded-2xl sm:block" /></div>
      ) : isError || !data ? (
        <div className="mt-2">
          <p className="text-sm text-[var(--muted)]">Yorumlar şu an yüklenemedi.</p>
          <button type="button" onClick={() => void refetch()} disabled={isFetching} className="mt-1 min-h-11 text-xs font-bold text-[var(--brand-strong)] underline disabled:opacity-50">{isFetching ? "Deneniyor…" : "Tekrar dene"}</button>
        </div>
      ) : (
        <div ref={scroller} className="-mx-1 mt-3 flex snap-x snap-mandatory gap-3 overflow-x-auto px-1 pb-1">
          {data.periods.map((period) => <PeriodPanel key={period.start} period={period} points={points} />)}
        </div>
      )}
    </section>
  );
}

function PeriodPanel({ period, points }: { period: ProgressPeriodSummary; points: GrowthPoint[] }) {
  const [expanded, setExpanded] = useState(false);
  const start = new Date(`${period.start}T00:00:00`), end = new Date(`${period.end}T23:59:59`);
  const inPeriod = points.filter((point) => { const at = new Date(point.startAt); return at >= start && at <= end; });
  const net = inPeriod.reduce((total, point) => total + point.delta, 0);
  const tone = !inPeriod.length ? "bg-[var(--surface-muted)]" : net > 0.05 ? "bg-[var(--success-soft)] text-[var(--success-strong)]" : net < -0.05 ? "bg-[var(--danger-soft)] text-[var(--danger-strong)]" : "bg-[var(--surface-muted)]";
  const long = (period.summary?.length ?? 0) > 260;

  return (
    <article className={`flex w-[85%] shrink-0 snap-start flex-col rounded-2xl p-4 sm:w-[calc(50%-.375rem)] xl:w-[calc(33.333%-.5rem)] ${period.isCurrent ? "bg-[var(--today-tint)] ring-1 ring-inset ring-[var(--brand)]/25" : "bg-[var(--background)]"}`}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-sm font-bold">{SHORT_DATE.format(start)} – {SHORT_DATE.format(end)}</p>
          <p className="text-xs text-[var(--muted)]">{period.isCurrent ? "Sürüyor · " : ""}{period.noteCount} not{inPeriod.length ? ` · ${inPeriod.length} ders` : ""}</p>
        </div>
        {inPeriod.length > 0 && <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-extrabold tabular-nums ${tone}`} title="Bu dönemde gelişim çizgisindeki net değişim">{signed(net)}</span>}
      </div>
      <div className="mt-3 flex-1 text-sm leading-relaxed">
        {period.status === "Ready" && period.summary ? (
          <>
            <p className={expanded || !long ? "" : "line-clamp-5"}>{period.summary}</p>
            {long && <button type="button" onClick={() => setExpanded((value) => !value)} className="mt-1 min-h-9 text-xs font-bold text-[var(--brand-strong)]">{expanded ? "Daha az" : "Devamı"}</button>}
            {period.isStale && <p className="mt-1 text-xs text-[var(--muted)]">Döneme sonradan eklenen notlar yorumu yenileyemedi; sonraki açılışta yeniden denenir.</p>}
          </>
        ) : period.status === "Waiting" ? (
          <p className="text-[var(--muted)]">Dönem sürüyor. 4 hafta dolunca bu dönemin notları yorumlanır.</p>
        ) : period.status === "Queued" ? (
          <p className="text-[var(--muted)]">Yorum hazırlanıyor; ekran bir sonraki açılışında görünür.</p>
        ) : period.status === "Unavailable" ? (
          <p className="text-[var(--muted)]">Yapay zekâ yorumu şu an kapalı. Okul için bir yapay zekâ anahtarı tanımlandığında dönem notlarından otomatik oluşur.</p>
        ) : (
          <p className="text-[var(--muted)]">Bu dönemin yorumu şu an hazırlanamadı; sonraki açılışta yeniden denenir.</p>
        )}
      </div>
      {period.generatedAt && period.status === "Ready" && <p className="mt-2 text-[.75rem] text-[var(--muted)]">Öğretmen notlarından · {SHORT_DATE.format(new Date(period.generatedAt))}</p>}
    </article>
  );
}
