"use client";

import { useState } from "react";
import { Modal } from "@/components/ui";
import { errorMessage } from "@/lib/api";
import {
  useGuardianMakeupSlots,
  useRequestLessonCancel,
  useRequestMakeup,
  useWithdrawLessonRequest,
  type GuardianLesson,
  type GuardianLessonRequest,
  type GuardianMakeupCredit,
} from "@/lib/guardian";
import { LoadError, Pill, SectionTitle, SkeletonStack, formatLastDay, formatLongDay, formatTime, formatTimeRange, schoolDay, type PillTone } from "./shared";

// Velinin okula açtığı talepler (docs/10-decisions.md BI). Metinler her yerde aynı şeyi söyler: talep
// göndermek dersi değiştirmez, okul onaylayana kadar ders planlıdır.

const NOTE_MAX = 300;

export function pendingRequestFor(requests: GuardianLessonRequest[] | undefined, target: { lessonId?: string; creditId?: string }) {
  return requests?.find((request) => request.status === "Pending" &&
    (target.lessonId ? request.lessonId === target.lessonId : request.makeupCreditId === target.creditId));
}

// İptal yalnızca başlamamış planlı ders için istenir (sunucu da aynısını denetler).
export function canRequestCancel(lesson: GuardianLesson, today: Date) {
  return lesson.status === "Normal" && new Date(lesson.startAt) > today;
}

function ErrorNote({ error }: { error: unknown }) {
  if (!error) return null;
  return <p role="alert" className="rounded-xl bg-[var(--danger-soft)] px-3 py-2.5 text-sm font-semibold text-[var(--danger-strong)]">{errorMessage(error, "Talep gönderilemedi. Tekrar deneyin.")}</p>;
}

function NoteField({ value, onChange, placeholder }: { value: string; onChange: (value: string) => void; placeholder: string }) {
  return (
    <label className="block text-[.8125rem] font-semibold text-[var(--muted)]">Okula not (isteğe bağlı)
      <textarea value={value} onChange={(event) => onChange(event.target.value)} maxLength={NOTE_MAX} rows={2} placeholder={placeholder} className="field mt-1 resize-y text-base" />
    </label>
  );
}

function SendButton({ pending, disabled, children }: { pending: boolean; disabled?: boolean; children: string }) {
  return (
    <button type="submit" disabled={pending || disabled} className="pressable min-h-12 w-full rounded-xl bg-[var(--brand-strong)] px-5 text-[.9375rem] font-bold text-white disabled:opacity-60">
      {pending ? "Gönderiliyor…" : children}
    </button>
  );
}

export function CancelRequestDialog({ lesson, noticeHours, today, onClose }: {
  lesson: GuardianLesson | null;
  noticeHours: number | undefined;
  today: Date;
  onClose: () => void;
}) {
  return (
    <Modal open={lesson !== null} title="Dersin iptalini isteyin" onClose={onClose} size="sm">
      {lesson && <CancelRequestForm key={lesson.id} lesson={lesson} noticeHours={noticeHours} today={today} onClose={onClose} />}
    </Modal>
  );
}

function CancelRequestForm({ lesson, noticeHours, today, onClose }: { lesson: GuardianLesson; noticeHours: number | undefined; today: Date; onClose: () => void }) {
  const send = useRequestLessonCancel();
  const [note, setNote] = useState("");
  const earnsCredit = noticeHours === undefined ? null : new Date(lesson.startAt).getTime() - today.getTime() >= noticeHours * 3_600_000;

  return (
    <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); send.mutate({ lessonId: lesson.id, note }, { onSuccess: onClose }); }}>
      <div>
        <p className="text-base font-bold first-letter:uppercase">{formatLongDay(lesson.startAt)}</p>
        <p className="text-sm text-[var(--muted)]">{formatTimeRange(lesson.startAt, lesson.endAt)} · {lesson.instrumentName} · {lesson.teacherName}</p>
      </div>
      {earnsCredit !== null && (
        <p className={`rounded-xl px-3 py-2.5 text-sm font-semibold ${earnsCredit ? "bg-[var(--success-soft)] text-[var(--success-strong)]" : "bg-[var(--warning-soft)] text-[var(--warning-strong)]"}`}>
          {earnsCredit
            ? "Okul onaylarsa bu ders için telafi hakkınız olur."
            : `Derse ${noticeHours} saatten az kaldığı için iptal edilirse telafi hakkı doğmaz.`}
        </p>
      )}
      <NoteField value={note} onChange={setNote} placeholder="Ör. şehir dışında olacağız" />
      <ErrorNote error={send.error} />
      <div>
        <SendButton pending={send.isPending}>İptal talebi gönder</SendButton>
        <p className="mt-2 text-center text-[.8125rem] text-[var(--muted)]">Okul onaylayana kadar ders planlı kalır.</p>
      </div>
    </form>
  );
}

export function MakeupRequestDialog({ credit, onClose }: { credit: GuardianMakeupCredit | null; onClose: () => void }) {
  return (
    <Modal open={credit !== null} title="Telafi saati seçin" description={credit ? `Telafi dersi en geç ${formatLastDay(credit.expiresAt)} günü yapılmalı.` : undefined} onClose={onClose} size="sm">
      {credit && <MakeupRequestForm key={credit.id} creditId={credit.id} onClose={onClose} />}
    </Modal>
  );
}

function MakeupRequestForm({ creditId, onClose }: { creditId: string; onClose: () => void }) {
  const { data, isLoading, isError, refetch, isFetching } = useGuardianMakeupSlots(creditId);
  const send = useRequestMakeup();
  const [day, setDay] = useState<string | null>(null);
  const [startAt, setStartAt] = useState<string | null>(null);
  const [note, setNote] = useState("");

  if (isLoading) return <SkeletonStack heights={["h-16", "h-32"]} />;
  if (isError || !data) return <LoadError message="Uygun saatler yüklenemedi" onRetry={refetch} pending={isFetching} />;
  if (data.schoolPlans) return <p className="text-sm">Bu telafi dersinin saatini okul planlıyor. Uygun bir gün için okula mesaj yazabilirsiniz.</p>;
  if (data.slots.length === 0) return <p className="text-sm">Bu tarihe kadar öğretmenin boş saati görünmüyor. Okula mesaj yazarsanız birlikte bir saat bulabilirsiniz.</p>;

  const days = new Map<string, string[]>();
  for (const slot of data.slots) days.set(schoolDay(slot), [...(days.get(schoolDay(slot)) ?? []), slot]);
  // Seçilen saat yenilemede düştüyse seçim de düşer.
  const activeDay = day && days.has(day) ? day : [...days.keys()][0]!;
  const times = days.get(activeDay)!;
  const selected = startAt && times.includes(startAt) ? startAt : null;

  return (
    <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); if (selected) send.mutate({ creditId, startAt: selected, note }, { onSuccess: onClose }); }}>
      <p className="text-sm text-[var(--muted)]">{data.instrumentName} · {data.teacherName} · {data.durationMinutes} dk</p>
      <label className="block text-[.8125rem] font-semibold text-[var(--muted)]">Gün
        <select value={activeDay} onChange={(event) => { setDay(event.target.value); setStartAt(null); }} className="field mt-1 text-base">
          {[...days].map(([key, slots]) => <option key={key} value={key}>{formatLongDay(slots[0]!)}</option>)}
        </select>
      </label>
      <div role="radiogroup" aria-label="Saat" className="grid max-h-56 grid-cols-4 gap-2 overflow-y-auto">
        {times.map((time) => (
          <button
            key={time}
            type="button"
            role="radio"
            aria-checked={time === selected}
            onClick={() => setStartAt(time)}
            className={`pressable min-h-11 rounded-xl text-[.9375rem] font-bold tabular-nums ${time === selected ? "bg-[var(--brand-strong)] text-white" : "border border-[var(--line)] bg-white"}`}
          >
            {formatTime(time)}
          </button>
        ))}
      </div>
      <NoteField value={note} onChange={setNote} placeholder="Ör. okuldan sonra daha rahat geliyoruz" />
      <ErrorNote error={send.error} />
      <div>
        <SendButton pending={send.isPending} disabled={!selected}>{selected ? "Telafi talebi gönder" : "Önce saat seçin"}</SendButton>
        <p className="mt-2 text-center text-[.8125rem] text-[var(--muted)]">Okul onaylayınca ders takvime eklenir.</p>
      </div>
    </form>
  );
}

const STATUS: Partial<Record<GuardianLessonRequest["status"], { label: string; tone: PillTone }>> = {
  Pending: { label: "Yanıt bekleniyor", tone: "amber" },
  Approved: { label: "Onaylandı", tone: "green" },
  Rejected: { label: "Kabul edilmedi", tone: "red" },
};

// Bekleyen ve sonuçlanan talepler, ilgili saat geçene kadar. Vazgeçilen ve kendiliğinden kapanan
// talepler listelenmez: velinin yapacağı bir şey kalmamıştır, sonuç takvimde görünür.
export function RequestList({ requests, studentId, today }: { requests: GuardianLessonRequest[] | undefined; studentId: string | undefined; today: Date }) {
  const withdraw = useWithdrawLessonRequest();
  const visible = (requests ?? []).filter((request) =>
    request.studentId === studentId && STATUS[request.status] &&
    (request.status === "Pending" || new Date(request.startAt) > today));
  if (visible.length === 0) return null;

  return (
    <>
      <SectionTitle>Talepleriniz</SectionTitle>
      <ul className="app-card divide-y divide-[var(--line)] overflow-hidden">
        {visible.map((request) => {
          const status = STATUS[request.status]!;
          return (
            <li key={request.id} className="px-4 py-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-bold">{request.kind === "Cancel" ? "Ders iptali" : "Telafi dersi"}</p>
                  <p className="text-[.8125rem] text-[var(--muted)]">{formatLongDay(request.startAt)} {formatTime(request.startAt)} · {request.instrumentName}</p>
                </div>
                <Pill tone={status.tone}>{status.label}</Pill>
              </div>
              {request.status === "Pending" && (
                <div className="mt-1 flex items-center justify-between gap-3">
                  <p className="text-[.8125rem] text-[var(--muted)]">{request.kind === "Cancel" ? "Yanıt gelene kadar ders planlı." : "Yanıt gelene kadar saat kesin değil."}</p>
                  <button type="button" disabled={withdraw.isPending} onClick={() => withdraw.mutate(request.id)} className="pressable -mr-2 min-h-11 shrink-0 rounded-xl px-2 text-sm font-bold text-[var(--brand-strong)] disabled:opacity-60">Vazgeç</button>
                </div>
              )}
              {request.status === "Rejected" && (
                <p className="mt-2 rounded-xl bg-[var(--surface-muted)] px-3 py-2 text-sm">
                  {request.decisionNote ? <>Okulun notu: {request.decisionNote}</> : request.kind === "Cancel" ? "Ders planlandığı gibi yapılacak." : "Başka bir saat isteyebilirsiniz."}
                </p>
              )}
              {request.status === "Approved" && request.earnsMakeupCredit && <p className="mt-1 text-[.8125rem] text-[var(--muted)]">Telafi hakkınız oluştu.</p>}
            </li>
          );
        })}
      </ul>
      {withdraw.isError && <p role="alert" className="mt-2 text-sm font-semibold text-[var(--danger-strong)]">{errorMessage(withdraw.error, "Vazgeçilemedi. Tekrar deneyin.")}</p>}
    </>
  );
}
