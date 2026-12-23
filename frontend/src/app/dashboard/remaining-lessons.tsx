"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Icon } from "@/components/icons";
import { Badge, Panel, type Tone } from "@/components/ui";
import { useCalendar, type CalendarLesson } from "@/lib/scheduling";

const VISIBLE_ROWS = 8;

// Bugünün kalan dersleri (docs/10-decisions.md BE): hafta özeti yalnızca sayar, bu liste "şimdi
// kim geliyor, kim gelmiyor" sorusunu yanıtlar. Takvimin kopyası değildir - saat ızgarası ve
// işlem düğmesi yok, satır dersi takvimde açar. Hafta özetinde başka haftaya gidilse de hep
// bugünü gösterir, o yüzden kendi sorgusu vardır.
export function RemainingLessons() {
  const now = useMinuteClock();
  const dayKey = new Date(now).toDateString();
  const { from, to } = useMemo(() => {
    const start = new Date(dayKey);
    const end = new Date(start);
    end.setDate(end.getDate() + 1);
    return { from: start.toISOString(), to: end.toISOString() };
  }, [dayKey]);
  const { data, isLoading, isError, isFetching, refetch } = useCalendar(from, to, { refetchInterval: 60_000 });
  const [showAll, setShowAll] = useState(false);

  // Ertelenen dersin eski satırı ve iptal edilen ders sayılmaz - hafta özetiyle aynı kural.
  const lessons = (data ?? []).filter((lesson) => lesson.status !== "Rescheduled" && lesson.status !== "Cancelled");
  const remaining = lessons.filter((lesson) => lesson.status !== "Completed" && new Date(lesson.endAt).getTime() > now);
  const slots = toSlots(remaining);
  const shown = showAll ? slots : slots.slice(0, VISIBLE_ROWS);
  const finished = lessons.length - remaining.length;
  const notComing = remaining.filter((lesson) => lesson.rsvpResponse === "NotAttending").length;
  const late = remaining.filter((lesson) => lesson.rsvpResponse === "AttendingLate").length;
  // Telefonda başlık satırına yalnızca kalan ders sayısı sığar; yanıtlar zaten satırlarda görünür.
  const details = [
    remaining.length > 0 && finished > 0 ? `${finished} bitti` : null,
    notComing > 0 ? `${notComing} gelemiyor` : null,
    late > 0 ? `${late} gecikecek` : null,
  ].filter(Boolean).join(" · ");

  return (
    <Panel title="Bugün kalan dersler" meta={remaining.length > 0 && <>{remaining.length} ders kaldı{details && <span className="max-sm:hidden"> · {details}</span>}</>} flush>
      {isLoading ? (
        <div className="space-y-2 p-3">{Array.from({ length: 3 }, (_, index) => <div key={index} className="skeleton h-11 rounded-xl" />)}</div>
      ) : isError && !data ? (
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <p className="text-sm font-bold">Bugünün dersleri yüklenemedi</p>
          <button type="button" onClick={() => void refetch()} disabled={isFetching} className="btn btn-quiet disabled:opacity-50">{isFetching ? "Yükleniyor…" : "Tekrar dene"}</button>
        </div>
      ) : slots.length === 0 ? (
        <p className="text-meta px-4 py-4">{lessons.length ? `Bugünün dersleri bitti · ${lessons.length} ders` : "Bugün ders yok."}</p>
      ) : (
        <>
          <ul className="divide-y divide-[var(--line)]">
            {shown.map((slot) => <SlotRow key={slot[0]!.id} lessons={slot} now={now} />)}
          </ul>
          {slots.length > VISIBLE_ROWS && (
            <div className="border-t border-[var(--line)] px-4 py-1.5">
              <button type="button" onClick={() => setShowAll((value) => !value)} aria-expanded={showAll} className="btn btn-quiet">{showAll ? "Daha az göster" : `${slots.length - VISIBLE_ROWS} satır daha göster`}</button>
            </div>
          )}
        </>
      )}
    </Panel>
  );
}

function SlotRow({ lessons, now }: { lessons: CalendarLesson[]; now: number }) {
  const lesson = lessons[0]!;
  const isGroup = Boolean(lesson.lessonGroupId);
  const ongoing = new Date(lesson.startAt).getTime() <= now;
  return (
    <li>
      <Link href={`/dashboard/calendar?lesson=${lesson.id}`} className="pressable grid min-h-12 grid-cols-[3.25rem_minmax(0,1fr)_auto_auto] items-center gap-x-3 px-4 py-2 hover:bg-[var(--surface-muted)] sm:grid-cols-[3.25rem_minmax(0,1.4fr)_minmax(0,1fr)_12rem_auto]">
        <span className="tabular-nums">
          <span className="block text-sm font-bold">{timeOf(lesson.startAt)}</span>
          {ongoing && <span className="block text-[.72rem] font-bold text-[var(--brand-strong)]">Şu an</span>}
        </span>
        <span className="min-w-0">
          <span className="block truncate text-sm font-bold">{isGroup ? lesson.lessonGroupName ?? `${lesson.instrumentName} grubu` : lesson.studentName}</span>
          <span className="text-meta block truncate">
            {isGroup ? `${lessons.length} öğrenci` : lesson.instrumentName}{lesson.status === "Makeup" && " · Telafi"}
            <span className="sm:hidden"> · {lesson.teacherName}</span>
          </span>
        </span>
        <span className="text-meta hidden truncate sm:block">{lesson.teacherName}</span>
        <span className="flex justify-end gap-1 max-sm:flex-col max-sm:items-end"><Replies lessons={lessons} /></span>
        <Icon name="chevron" className="h-4 w-4 text-[var(--muted)]" />
      </Link>
    </li>
  );
}

// "Yanıt yok" bilerek soluk: hatırlatma derse yakın gider (BA), günün büyük bölümünde çoğu
// dersin yanıtı olmaması olağandır; uyarı rengi olsaydı liste sürekli yanlış alarm verirdi.
function Replies({ lessons }: { lessons: CalendarLesson[] }) {
  const single = lessons.length === 1;
  const count = (response: CalendarLesson["rsvpResponse"]) => lessons.filter((lesson) => lesson.rsvpResponse === response).length;
  const replies: { label: string; tone: Tone; total: number }[] = [
    { label: single ? "Gelemiyor" : "gelemiyor", tone: "danger" as const, total: count("NotAttending") },
    { label: single ? "Gecikecek" : "gecikecek", tone: "warning" as const, total: count("AttendingLate") },
    { label: single ? "Geliyor" : "geliyor", tone: "success" as const, total: count("Attending") },
  ].filter((reply) => reply.total > 0);
  if (!replies.length) return <span className="text-meta whitespace-nowrap">Yanıt yok</span>;
  return replies.map((reply) => <Badge key={reply.label} tone={reply.tone}>{single ? reply.label : `${reply.total} ${reply.label}`}</Badge>);
}

// Aynı grubun aynı saatteki dersleri tek satırdır (takvimdeki sınıf kartıyla aynı anahtar).
function toSlots(lessons: CalendarLesson[]): CalendarLesson[][] {
  const slots = new Map<string, CalendarLesson[]>();
  for (const lesson of [...lessons].sort((a, b) => a.startAt.localeCompare(b.startAt) || a.teacherName.localeCompare(b.teacherName, "tr-TR"))) {
    const key = lesson.lessonGroupId ? `${lesson.lessonGroupId}|${new Date(lesson.startAt).getTime()}` : lesson.id;
    slots.set(key, [...(slots.get(key) ?? []), lesson]);
  }
  return [...slots.values()];
}

function timeOf(value: string) {
  return new Date(value).toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });
}

// Biten ders kendiliğinden düşsün, gece yarısı liste yeni güne geçsin diye dakikada bir ilerler.
function useMinuteClock() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}
