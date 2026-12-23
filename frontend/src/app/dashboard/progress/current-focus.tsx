import type { ProgressEntry } from "@/lib/progress";
import { formatDate } from "./format";

// Öğretmenin derse girerken ilk bakacağı şey: en son verilen ödev ve bir sonraki hedef. Akıştaki
// her kayıtta tekrar eden renkli kutular yerine bir kez, gelişim çizgisinin yanında (BD3) -
// önceden grafiğin, yorumların ve karnelerin altında, ilk ekranın dışında kalıyordu.
//
// `instrumentId` verilirse yalnızca o enstrümanın notlarına bakar: iki kursu olan öğrencide
// çizgide gitar seçiliyken piyano ödevi görünmesin.
export function CurrentFocus({ entries, instrumentId, className = "" }: { entries: ProgressEntry[]; instrumentId?: string; className?: string }) {
  const scoped = instrumentId ? entries.filter((entry) => entry.instrumentId === instrumentId) : entries;
  const homework = scoped.find((entry) => entry.homework);
  const goal = scoped.find((entry) => entry.nextGoal);
  if (!homework && !goal) return null;

  return (
    <section className={className} aria-label="Güncel ödev ve hedef">
      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1">
        {homework && <FocusItem label="Ödev" tone="warning" text={homework.homework!} entry={homework} />}
        {goal && <FocusItem label="Sonraki hedef" tone="success" text={goal.nextGoal!} entry={goal} />}
      </dl>
    </section>
  );
}

function FocusItem({ label, tone, text, entry }: { label: string; tone: "warning" | "success"; text: string; entry: ProgressEntry }) {
  const bar = tone === "warning" ? "bg-[var(--warning)]" : "bg-[var(--success)]";
  const color = tone === "warning" ? "text-[var(--warning-strong)]" : "text-[var(--success-strong)]";
  return (
    <div className="flex gap-3">
      <span aria-hidden className={`w-1 shrink-0 rounded-full ${bar}`} />
      <div className="min-w-0">
        <dt className={`text-xs font-bold ${color}`}>{label}</dt>
        <dd className="mt-0.5 text-sm leading-relaxed">{text}</dd>
        <dd className="mt-1 text-xs text-[var(--muted)]">{formatDate(entry.lessonStartAt, true)} · {entry.teacherName}</dd>
      </div>
    </div>
  );
}
