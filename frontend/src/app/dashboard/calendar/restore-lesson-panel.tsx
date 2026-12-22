"use client";

import { useState } from "react";
import { errorMessage } from "@/lib/api";
import { useRestoreLesson } from "@/lib/attendance";
import type { CalendarLesson } from "@/lib/scheduling";

// İptal edilen dersi programa geri koyar (docs/10-decisions.md AZ): veli iptal etti, sonra
// "yetişiyoruz" diye aradı. Ders kendi gününe döner, istenirse o gün başka bir saate; iptalin
// doğurduğu telafi hakkı geri alınır. Kurallar ve çakışma denetimi sunucuda (RestoreLesson.cs).

function startOfDay(date: Date) {
  const day = new Date(date);
  day.setHours(0, 0, 0, 0);
  return day;
}

function timeValueOf(date: Date) {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

// Öğretmen bugünün dersini saati geçmiş olsa da geri koyar; daha eski günler yöneticinindir.
export function canRestoreLesson(lesson: CalendarLesson, canManage: boolean, isAdmin: boolean, now: Date) {
  return canManage && lesson.status === "Cancelled" && (isAdmin || new Date(lesson.startAt) >= startOfDay(now));
}

export function RestoreLessonPanel({ lesson, onRestored, onCancel }: {
  lesson: CalendarLesson;
  onRestored: (message: string) => void;
  onCancel: () => void;
}) {
  const originalStart = new Date(lesson.startAt);
  const originalTime = timeValueOf(originalStart);
  const [time, setTime] = useState(originalTime);
  const [error, setError] = useState<string | null>(null);
  const restore = useRestoreLesson();
  const day = originalStart.toLocaleDateString("tr-TR", { weekday: "long", day: "numeric", month: "long" });

  async function handleRestore() {
    setError(null);
    const [hour, minute] = time.split(":").map(Number);
    const startAt = new Date(originalStart);
    startAt.setHours(hour ?? 0, minute ?? 0, 0, 0);
    try {
      const result = await restore.mutateAsync({ lessonId: lesson.id, startAt: time === originalTime ? undefined : startAt.toISOString() });
      onRestored(`${lesson.studentName} programa geri kondu: ${day} ${time}.${result.makeupCreditRevoked ? " Telafi hakkı geri alındı." : ""}`);
    } catch (err) {
      setError(errorMessage(err, "Ders programa geri konamadı."));
    }
  }

  return (
    <div className="border-t border-[var(--line)] bg-[var(--brand-soft)]/50 p-4">
      <p className="text-sm font-bold">Ders programa geri konsun mu?</p>
      <p className="text-meta mt-1">İptal geri alınır ve ders {day} günü yapılacak olarak görünür. İptalden doğan telafi hakkı varsa o da geri alınır.</p>
      <label className="mt-3 block text-micro text-[var(--muted)]">Ders saati
        <input type="time" step={300} value={time} onChange={(event) => { setTime(event.target.value); setError(null); }} className="field mt-1 min-h-11 bg-white text-sm font-semibold" />
      </label>
      <p className="text-meta mt-1.5">Başka bir saatte geleceklerse saati değiştir.</p>
      {error && <p role="alert" className="mt-3 rounded-lg bg-[var(--danger-soft)] px-3 py-2 text-xs font-semibold text-[var(--danger-strong)]">{error}</p>}
      <div className="mt-3 flex flex-wrap justify-end gap-2">
        <button type="button" onClick={onCancel} disabled={restore.isPending} className="btn btn-quiet">Vazgeç</button>
        <button type="button" onClick={() => void handleRestore()} disabled={restore.isPending || !time} className="btn btn-primary">{restore.isPending ? "Kaydediliyor…" : "Dersi geri koy"}</button>
      </div>
    </div>
  );
}

// Takvim iptal edilen dersi göstermez (saat boş sayılır); haftanın iptalleri bu listeden görülür
// ve geri konur.
export function CancelledLessonsList({ lessons, canManage, isAdmin, now, onRestored }: {
  lessons: CalendarLesson[];
  canManage: boolean;
  isAdmin: boolean;
  now: Date;
  onRestored: (message: string) => void;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  return (
    <ul className="space-y-2">
      {lessons.map((lesson) => {
        const start = new Date(lesson.startAt);
        const open = openId === lesson.id;
        return (
          <li key={lesson.id} className="overflow-hidden rounded-xl border border-[var(--line)] bg-white">
            <div className="flex items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <p className="text-sm font-bold">{lesson.studentName}</p>
                <p className="text-meta mt-0.5">{start.toLocaleDateString("tr-TR", { weekday: "long", day: "numeric", month: "short" })} {timeValueOf(start)} · {lesson.instrumentName} · {lesson.teacherName}</p>
              </div>
              {!open && canRestoreLesson(lesson, canManage, isAdmin, now) && (
                <button type="button" onClick={() => setOpenId(lesson.id)} aria-label={`${lesson.studentName} dersini geri koy`} className="btn btn-quiet shrink-0">Geri koy</button>
              )}
            </div>
            {open && <RestoreLessonPanel lesson={lesson} onRestored={onRestored} onCancel={() => setOpenId(null)} />}
          </li>
        );
      })}
    </ul>
  );
}
