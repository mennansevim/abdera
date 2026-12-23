import type { ReactNode } from "react";
import type { AttendanceCard } from "@/lib/attendance";

// Delikli kartın çizimi: yöneticinin Aidatlar ekranı ve veli portalı aynı parçaları kullanır
// (docs/10-decisions.md AD18, BC). Kartı ve durumunu sunucu kurar; burası yalnızca çizer.

export type CardStatus = "owed" | "soon" | "ok" | "new";

export const STATUS_LABEL: Record<CardStatus, string> = { owed: "Ödenmedi", soon: "Yaklaşıyor", ok: "Tamam", new: "Başlamadı" };
const PILL_CLASS: Record<CardStatus, string> = {
  owed: "bg-[var(--danger-soft)] text-[var(--danger-strong)]",
  soon: "bg-[var(--warning-soft)] text-[var(--warning-strong)]",
  ok: "bg-[var(--success-soft)] text-[var(--success-strong)]",
  new: "bg-[var(--surface-muted)] text-[var(--muted)]",
};

export function statusOf(card: Pick<AttendanceCard, "state">): CardStatus {
  switch (card.state) {
    case "Unpaid": return "owed";
    case "LastLesson":
    case "AwaitingPayment": return "soon";
    case "InProgress":
    case "NextPrepaid": return "ok";
    case "NotStarted": return "new";
  }
}

const shortDate = new Intl.DateTimeFormat("tr-TR", { day: "2-digit", month: "2-digit" });
const dayOf = (iso: string) => new Date(`${iso}T00:00:00`);
export const shortDay = (iso: string) => shortDate.format(dayOf(iso));
const daysSince = (iso: string) => Math.floor((Date.now() - dayOf(iso).getTime()) / 86_400_000);

export interface CardSummary { state: AttendanceCard["state"]; filled: number }

// Kartın altındaki tek satır: satırın neden o durumda olduğu. dueDate en eski ödenmemiş dönemin vadesi.
export function cardNote(card: CardSummary, dueDate: string | null) {
  if (card.state === "Unpaid") {
    if (!dueDate) return null;
    // Gecikme vadeden hesaplanır: kayıttaki durum her zaman Overdue'ya çevrilmiş olmayabilir.
    const late = daysSince(dueDate);
    return late > 0 ? `${late} gün gecikti` : late === 0 ? "vadesi bugün" : `vade ${shortDay(dueDate)}`;
  }
  if (card.state === "AwaitingPayment") return "yeni kart başlıyor";
  if (card.state === "LastLesson") return "1 ders kaldı";
  if (card.state === "NextPrepaid") return "sonraki kart peşin";
  if (card.state === "InProgress") return `${4 - card.filled} ders hakkı`;
  return "ilk ders yazılmadı";
}

export function StatusPill({ status, children }: { status: CardStatus; children?: ReactNode }) {
  return <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-bold ${PILL_CLASS[status]}`}>
    <span aria-hidden className="size-1.5 rounded-full bg-current" />{children ?? STATUS_LABEL[status]}
  </span>;
}

export function Hole({ filled, label, size = "md" }: { filled: boolean; label: string; size?: "md" | "lg" }) {
  const box = size === "lg" ? "size-10 text-base" : "size-8 text-sm";
  return <span aria-hidden className={`grid shrink-0 place-items-center rounded-full font-bold ${box} ${filled ? "bg-[var(--success)] text-white" : "border-2 border-dashed border-[var(--line)] text-[.7rem] text-[var(--muted)]"}`}>{filled ? "✓" : label}</span>;
}

export function Coin({ tone, size = "md" }: { tone: "paid" | "owed" | "none"; size?: "md" | "lg" }) {
  const box = size === "lg" ? "size-11" : "size-9";
  const look = tone === "paid" ? "border-2 border-[var(--success)] bg-[var(--success-soft)] text-[var(--success-strong)]"
    : tone === "owed" ? "bg-[var(--danger)] text-white"
    : "border-2 border-dashed border-[var(--muted)] text-[var(--muted)]";
  return <span aria-hidden className={`grid shrink-0 place-items-center rounded-full font-extrabold ${box} ${look}`}>₺</span>;
}

// Kartın gövdesi: 4 delik, noktalı çizgi ve sonda para yuvası.
export function PunchRow({ status, filled }: { status: CardStatus; filled: number }) {
  return <div role="img" className="flex items-center gap-2" aria-label={`Bu kartta ${filled}/4 ders`}>
    {[0, 1, 2, 3].map((index) => <Hole key={index} filled={index < filled} label={String(index + 1)} />)}
    <span aria-hidden className="flex-1 border-t-2 border-dotted border-[var(--line)]" />
    <Coin tone={status === "owed" ? "owed" : status === "new" ? "none" : "paid"} />
  </div>;
}
