"use client";

import { useRef, useState } from "react";
import { Icon } from "@/components/icons";
import { useProgressSummaries, type GrowthPoint, type ProgressPeriodSummary } from "@/lib/progress";
import { deltaTone, RATING_BG, RATING_TEXT, signed } from "./growth-format";

const SHORT_DATE = new Intl.DateTimeFormat("tr-TR", { day: "numeric", month: "short" });

// "4 haftalık paletler": her dönemin yapay zekâ yorumu kendi kartında, en yeni solda. Yorum
// dönem bitince bir kez üretilir; süren dönem "4 hafta dolunca" der. Yorum yalnızca okul
// ekibine gösterilir - ham öğretmen notlarından türediği için veli portalına gitmez.
export function AiPeriodPanels({ studentId, points }: { studentId: string; points: GrowthPoint[] }) {
  const { data, isLoading, isError, isFetching, refetch } = useProgressSummaries(studentId);
  const scroller = useRef<HTMLDivElement>(null);
  if (!isLoading && !isError && !data?.periods.length) return null;
  // Anahtar yokken aynı açıklama her dönem kartında tekrar ediyordu; bir kez, başlığın altında yazılır.
  const unavailable = data?.periods.some((period) => period.status === "Unavailable") ?? false;

  function scrollBy(direction: 1 | -1) {
    const element = scroller.current;
    if (!element) return;
    element.scrollBy({ left: direction * element.clientWidth * 0.8, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }

  return (
    <section className="app-card p-4" aria-labelledby="ai-periods-title" aria-busy={isLoading}>
      <div className="flex items-center justify-between gap-2">
        <h2 id="ai-periods-title" className="flex min-w-0 items-center gap-1.5 text-title"><Icon name="sparkles" className="h-4 w-4 shrink-0 text-[var(--brand-strong)]" /><span>Yapay zekâ yorumları <span className="whitespace-nowrap text-xs font-semibold text-[var(--muted)]">· 4 haftalık</span></span></h2>
        {(data?.periods.length ?? 0) > 1 && (
          <div className="flex gap-1">
            <button type="button" onClick={() => scrollBy(-1)} aria-label="Daha yeni dönemler" className="icon-btn icon-btn-quiet">‹</button>
            <button type="button" onClick={() => scrollBy(1)} aria-label="Daha eski dönemler" className="icon-btn icon-btn-quiet">›</button>
          </div>
        )}
      </div>
      {unavailable && <p className="text-meta mt-1">Yapay zekâ yorumu şu an kapalı. Okul için bir anahtar tanımlandığında dönem notlarından otomatik oluşur.</p>}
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
  const tone = deltaTone(net);
  const long = (period.summary?.length ?? 0) > 260;

  return (
    <article className={`flex w-[85%] shrink-0 snap-start flex-col rounded-2xl p-4 sm:w-[calc(50%-.375rem)] xl:w-[calc(33.333%-.5rem)] ${period.isCurrent ? "bg-[var(--today-tint)] ring-1 ring-inset ring-[var(--brand)]/25" : "bg-[var(--background)]"}`}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-sm font-bold">{SHORT_DATE.format(start)} – {SHORT_DATE.format(end)}</p>
          <p className="text-xs text-[var(--muted)]">{period.isCurrent ? "Sürüyor · " : ""}{period.noteCount} not{inPeriod.length ? ` · ${inPeriod.length} ders` : ""}</p>
        </div>
        {inPeriod.length > 0 && <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-extrabold tabular-nums ${RATING_BG[tone]} ${RATING_TEXT[tone]}`} title="Bu dönemde gelişim çizgisindeki net değişim">{signed(net)}</span>}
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
          <p className="text-[var(--muted)]">Bu dönemin yorumu yok.</p>
        ) : (
          <p className="text-[var(--muted)]">Bu dönemin yorumu şu an hazırlanamadı; sonraki açılışta yeniden denenir.</p>
        )}
      </div>
      {period.generatedAt && period.status === "Ready" && <p className="mt-2 text-[.75rem] text-[var(--muted)]">Öğretmen notlarından · {SHORT_DATE.format(new Date(period.generatedAt))}</p>}
    </article>
  );
}
