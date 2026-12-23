"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { GrowthPoint, StudentGrowth } from "@/lib/progress";
import { fmt, ratingInfo, signed } from "./growth-format";

const MONTHS = ["Oca", "Şub", "Mar", "Nis", "May", "Haz", "Tem", "Ağu", "Eyl", "Eki", "Kas", "Ara"];

export function BandLegend({ growth }: { growth: StudentGrowth }) {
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

export function GrowthChart({ growth, points, startScore, selected, onSelect }: { growth: StudentGrowth; points: GrowthPoint[]; startScore: number; selected: number; onSelect: (index: number) => void }) {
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
