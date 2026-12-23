import { LESSON_RATINGS } from "@/components/quick-note-bar";
import type { GrowthPoint } from "@/lib/progress";

// Gelişim çizgisi, özet kutuları ve 4 haftalık yorum kartlarının ortak gösterim dili.
export const fmt = (value: number) => (Math.round(value * 10) / 10).toLocaleString("tr-TR", { maximumFractionDigits: 1 });
export const signed = (value: number) => (Math.abs(value) < 0.05 ? "±0" : `${value > 0 ? "+" : "−"}${fmt(Math.abs(value))}`);

export function ratingInfo(point: GrowthPoint) {
  if (point.kind === "Absent") return { label: "Gelmedi", glyph: "○", tone: "none" as const };
  if (point.kind === "Excused") return { label: "Mazeretli", glyph: "○", tone: "none" as const };
  const rating = LESSON_RATINGS.find((item) => item.value === point.rating);
  if (!rating) return { label: "Derecesiz", glyph: "○", tone: "none" as const };
  return { label: rating.label, glyph: rating.glyph, tone: rating.tone };
}

export const RATING_TEXT = { up: "text-[var(--success-strong)]", down: "text-[var(--danger)]", flat: "text-[var(--muted)]", none: "text-[var(--muted)]" };
export const RATING_BG = { up: "bg-[var(--success-soft)]", down: "bg-[var(--danger-soft)]", flat: "bg-[var(--surface-muted)]", none: "bg-white ring-1 ring-inset ring-[var(--line)]" };

// Net değişimin zemini: artı yeşil, eksi kırmızı, yerinde sayan nötr.
export function deltaTone(value: number) {
  return value > 0.05 ? "up" as const : value < -0.05 ? "down" as const : "flat" as const;
}
