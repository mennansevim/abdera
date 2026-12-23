"use client";

import { useMemo } from "react";
import type { GuardianLesson, GuardianLessonRequest } from "@/lib/guardian";
import { canRequestCancel, pendingRequestFor } from "./requests";
import { EmptyCard, LoadError, Pill, SkeletonStack, ViewHeader, formatDayLabel, formatLongDay, formatTime, rsvpPill, schoolDay } from "./shared";

// Eski ekran yalnızca bugünden başlayan 7 günü gün gün seçtiriyordu; veli "bir sonraki ders ne
// zaman?" sorusu için gün gün dokunmak zorundaydı. Artık yüklenen 60 günün tamamı gün başlıklı
// tek bir ajanda listesi - kaydırmak yeterli.
export function CalendarView({ lessons, loading, error, refetch, today, requests, onRequestCancel }: {
  lessons: GuardianLesson[] | undefined;
  loading: boolean;
  error: boolean;
  refetch: () => unknown;
  today: Date;
  requests: GuardianLessonRequest[] | undefined;
  onRequestCancel: (lesson: GuardianLesson) => void;
}) {
  const days = useMemo(() => {
    const groups = new Map<string, GuardianLesson[]>();
    // Başlamış ama bitmemiş ders listede kalır; biten ders düşer.
    const ahead = (lessons ?? []).filter((lesson) => new Date(lesson.endAt) > today);
    for (const lesson of ahead.sort((a, b) => a.startAt.localeCompare(b.startAt))) {
      const key = schoolDay(lesson.startAt);
      groups.set(key, [...(groups.get(key) ?? []), lesson]);
    }
    return [...groups.values()];
  }, [lessons, today]);

  return (
    <div>
      <ViewHeader title="Takvim" subtitle="Önümüzdeki iki ayın dersleri" />
      {loading ? (
        <SkeletonStack heights={["h-24", "h-24", "h-24"]} />
      ) : error ? (
        <LoadError message="Takvim yüklenemedi" onRetry={refetch} />
      ) : days.length === 0 ? (
        <EmptyCard icon="calendar">Önümüzdeki günlerde planlanmış ders yok.</EmptyCard>
      ) : (
        <div className="space-y-5">
          {days.map((dayLessons) => {
            const first = dayLessons[0]!;
            const label = formatDayLabel(first.startAt, today);
            const isToday = label === "Bugün";
            return (
              <section key={first.id}>
                <h2 className={`mb-2 text-sm font-bold first-letter:uppercase ${isToday ? "text-[var(--brand-strong)]" : "text-[var(--muted)]"}`}>
                  {label === "Bugün" || label === "Yarın"
                    ? `${label} · ${formatLongDay(first.startAt)}`
                    : label}
                </h2>
                <div className="space-y-2">
                  {dayLessons.map((lesson) => (
                    <LessonRow
                      key={lesson.id}
                      lesson={lesson}
                      highlight={isToday}
                      cancelRequested={!!pendingRequestFor(requests, { lessonId: lesson.id })}
                      onRequestCancel={requests && canRequestCancel(lesson, today) ? () => onRequestCancel(lesson) : undefined}
                    />
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}

function LessonRow({ lesson, highlight, cancelRequested, onRequestCancel }: {
  lesson: GuardianLesson;
  highlight: boolean;
  cancelRequested: boolean;
  onRequestCancel?: () => void;
}) {
  const pill = rsvpPill(lesson);
  const cancelled = lesson.status === "Cancelled" || lesson.status === "Rescheduled";
  return (
    <article className={`app-card flex items-center gap-3 px-4 py-3 ${highlight ? "ring-2 ring-[var(--brand-soft)]" : ""} ${cancelled ? "opacity-70" : ""}`}>
      <div className="w-14 shrink-0 text-center">
        <p className={`text-base font-bold tabular-nums ${cancelled ? "line-through" : ""}`}>{formatTime(lesson.startAt)}</p>
        <p className="text-[.8125rem] tabular-nums text-[var(--muted)]">{formatTime(lesson.endAt)}</p>
      </div>
      <div className="h-10 w-px shrink-0 bg-[var(--line)]" />
      <div className="min-w-0 flex-1">
        <p className={`truncate text-[.9375rem] font-bold ${cancelled ? "line-through" : ""}`}>{lesson.instrumentName}</p>
        <p className="truncate text-[.8125rem] text-[var(--muted)]">{lesson.teacherName}</p>
      </div>
      <div className="flex shrink-0 flex-col items-end">
        {cancelRequested
          ? <Pill tone="amber" icon="clock">İptal istendi</Pill>
          : pill && <Pill tone={pill.tone} icon={pill.icon}>{pill.label}</Pill>}
        {!cancelRequested && onRequestCancel && (
          <button type="button" onClick={onRequestCancel} aria-label={`${formatLongDay(lesson.startAt)} dersinin iptalini iste`} className="pressable -mr-2 min-h-11 rounded-xl px-2 text-[.8125rem] font-bold text-[var(--muted)]">
            İptal iste
          </button>
        )}
      </div>
    </article>
  );
}
