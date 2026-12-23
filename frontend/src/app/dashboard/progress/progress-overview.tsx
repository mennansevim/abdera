"use client";

import { useState } from "react";
import { useStudentGrowth, type GrowthPoint, type GrowthTrack, type ProgressEntry, type StudentGrowth } from "@/lib/progress";
import { AiPeriodPanels } from "./ai-periods";
import { CurrentFocus } from "./current-focus";
import { BandLegend, GrowthChart } from "./growth-chart";
import { deltaTone, fmt, RATING_BG, RATING_TEXT, ratingInfo, signed } from "./growth-format";

// Gelişim günlüğünün en üstü (docs/10-decisions.md AS): bölgeli gelişim çizgisi + küçük
// ayrıntılar ve güncel ödev/hedef, altında 4 haftalık yapay zekâ yorumları (ai-periods.tsx). Kullanıcı isteği: "iki ayrı gelişim
// ekranı olmasın, en üstte grafik ve ufak detaylar görünsün; her yapay zeka yorumunu 4 haftalık
// paletlerde gösterebilelim." Hesap sunucuda (GrowthTrack); burada yalnızca çizim var.
//
// Çizgi bir ortalama değil birikimdir: İyi/Çok iyi ders yukarı taşır, Standart düz bırakır,
// Eksik/Zayıf aşağı indirir; gelmediği, mazeretli ya da derecesiz ders boş halkadır.

// Çok uzun geçmişte grafik okunmaz hale gelmesin: son N ders çizilir, çizgi o dersten önceki
// puandan başlar.
const VISIBLE_POINTS = 24;
const LONG_DATE = new Intl.DateTimeFormat("tr-TR", { day: "numeric", month: "long" });
const SHORT_DATE = new Intl.DateTimeFormat("tr-TR", { day: "numeric", month: "short" });

function zoneOf(score: number, growth: StudentGrowth) {
  if (score >= growth.takdirScore) return { label: "Takdir", dot: "bg-[var(--warning)]" };
  if (score >= growth.tesekkurScore) return { label: "Teşekkür", dot: "bg-[var(--brand)]" };
  return { label: "Gelişiyor", dot: "bg-[var(--muted)]" };
}

export function ProgressOverview({ studentId, entries }: { studentId: string; entries: ProgressEntry[] }) {
  const { data: growth, isLoading, isError, isFetching, refetch } = useStudentGrowth(studentId);
  const [instrumentId, setInstrumentId] = useState<string | null>(null);
  const track = growth?.tracks.find((item) => item.instrumentId === instrumentId) ?? growth?.tracks[0];

  return (
    <div className="space-y-3">
      {isLoading ? (
        <div className="skeleton h-[22rem] rounded-[1.35rem]" />
      ) : isError || !growth ? (
        <>
          <div className="flex items-center justify-between gap-3 rounded-[1.35rem] bg-[var(--danger-soft)] p-4">
            <p className="text-sm font-bold text-[var(--danger-strong)]">Gelişim çizgisi yüklenemedi</p>
            <button type="button" onClick={() => void refetch()} disabled={isFetching} className="btn btn-quiet disabled:opacity-50">{isFetching ? "Yükleniyor…" : "Tekrar dene"}</button>
          </div>
          <CurrentFocus entries={entries} className="app-card p-4" />
        </>
      ) : !track || !track.points.length ? (
        <section className="app-card p-4" aria-label="Gelişim çizgisi">
          <p className="text-title">Gelişim çizgisi</p>
          <p className="mt-1 text-sm text-[var(--muted)]">İlk dersler işlenip ders notunda &quot;Bu ders nasıldı?&quot; seçildikçe çizgi burada oluşur. Herkes 50&apos;den başlar; takdir eşiği {growth.takdirScore}.</p>
          <CurrentFocus entries={entries} className="mt-4 border-t border-[var(--line)] pt-4" />
        </section>
      ) : (
        <GrowthCard key={`${studentId}-${track.instrumentId}`} growth={growth} track={track} tracks={growth.tracks} entries={entries} onTrack={setInstrumentId} />
      )}
      <AiPeriodPanels studentId={studentId} points={track?.points ?? []} />
    </div>
  );
}

function GrowthCard({ growth, track, tracks, entries, onTrack }: { growth: StudentGrowth; track: GrowthTrack; tracks: GrowthTrack[]; entries: ProgressEntry[]; onTrack: (id: string) => void }) {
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
  const lastFourWeeks = sumSince(track.points, 28);
  const monthTone = deltaTone(lastFourWeeks);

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
            <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-full text-sm font-extrabold ${RATING_BG[info.tone]} ${RATING_TEXT[info.tone]}`}>{info.glyph}</span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold">{info.label}{point.ratingInferred ? " · nottan çıkarıldı" : ""} · {LONG_DATE.format(new Date(point.startAt))}</p>
              <p className="truncate text-xs text-[var(--muted)]">{point.note ? `“${point.note}”` : point.kind === "Rated" ? "Not metni yok" : "Hesaba girmez, çizgi yerinde kalır"}</p>
            </div>
            <span className={`shrink-0 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-extrabold ${point.kind === "Rated" ? RATING_BG[deltaTone(point.delta)] : "bg-[var(--surface-muted)]"}`}>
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
            <div className="rounded-2xl bg-[var(--surface-muted)] p-3">
              <p className="text-[.75rem] font-bold text-[var(--muted)]">Son 4 ders</p>
              {/* Ders başına bir kutu: "Çok iyi" iki üçgen olduğu için yan yana dizilen işaretler
                  4 ders yerine 5-6 ders gibi okunuyordu. */}
              {recent.length ? (
                <ul className="mt-1.5 flex gap-1">
                  {recent.map((item) => {
                    const rating = ratingInfo(item);
                    return (
                      <li key={item.lessonId} title={`${SHORT_DATE.format(new Date(item.startAt))} · ${rating.label}`} className={`grid h-6 min-w-0 flex-1 place-items-center rounded-md bg-white text-[.6rem] font-extrabold leading-none ${RATING_TEXT[rating.tone]}`}>
                        <span aria-hidden>{rating.glyph}</span><span className="sr-only">{rating.label}</span>
                      </li>
                    );
                  })}
                </ul>
              ) : <p className="mt-1 text-base font-extrabold">—</p>}
            </div>
            <div className={`rounded-2xl p-3 ${RATING_BG[monthTone]}`}>
              <p className="text-[.75rem] font-bold text-[var(--muted)]">Son 4 hafta</p>
              <p className={`mt-1 text-base font-extrabold tabular-nums ${RATING_TEXT[monthTone]}`}>{signed(lastFourWeeks)}</p>
            </div>
          </div>
          <CurrentFocus entries={entries} instrumentId={track.instrumentId} className="px-1 pt-1" />
        </aside>
      </div>
    </section>
  );
}

function sumSince(points: GrowthPoint[], days: number) {
  const from = Date.now() - days * 86_400_000;
  return points.filter((point) => new Date(point.startAt).getTime() >= from).reduce((total, point) => total + point.delta, 0);
}
