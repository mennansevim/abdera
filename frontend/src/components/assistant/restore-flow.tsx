"use client";

import { useMemo, useState } from "react";
import { addDays, dayLabel, hhmm, localDateKey, type AssistantMove, type AssistantStudent } from "@/lib/assistant";
import { errorMessage } from "@/lib/api";
import { useRestoreLesson } from "@/lib/attendance";
import { useCalendar } from "@/lib/scheduling";
import { Actions, AssistantCard, Choice, ConfirmBox, DoneLine, ErrorLine, GoLink, Loading, StudentHeading, WarningLine } from "./shared";

// "İptal etmiştim ama gelecekmiş, normal saatinde kalsın" (docs/10-decisions.md AZ): öğrencinin
// iptal edilmiş dersini bulur, onaydan sonra takvimle aynı uçla (POST /api/lessons/{id}/restore)
// geri koyar. Çakışma ve telafi hakkı kurallarını sunucu uygular.
const DAYS_BACK = 7;
const DAYS_AHEAD = 35;

export function RestoreFlow({ student, move = null }: { student: AssistantStudent; move?: AssistantMove | null }) {
  const range = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return { today, from: addDays(today, -DAYS_BACK).toISOString(), to: addDays(today, DAYS_AHEAD).toISOString() };
  }, []);
  const calendar = useCalendar(range.from, range.to, { refetchInterval: false });
  const restore = useRestoreLesson();
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [cancelled, setCancelled] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Bugün ve sonrası önce, geçmiş günler sonda: geri konacak ders çoğunlukla bugünündür.
  const lessons = useMemo(() => {
    const own = (calendar.data ?? [])
      .filter((lesson) => lesson.studentId === student.studentId && lesson.status === "Cancelled")
      .sort((a, b) => a.startAt.localeCompare(b.startAt));
    const isPast = (startAt: string) => new Date(startAt) < range.today;
    return [...own.filter((lesson) => !isPast(lesson.startAt)), ...own.filter((lesson) => isPast(lesson.startAt)).reverse()];
  }, [calendar.data, student.studentId, range.today]);

  const goCalendar = <Actions><GoLink href="/dashboard/calendar">Takvim</GoLink></Actions>;
  if (done) return <AssistantCard><StudentHeading student={student} /><DoneLine>{done}</DoneLine>{goCalendar}</AssistantCard>;
  if (cancelled) return <AssistantCard><StudentHeading student={student} /><p className="text-meta text-sm">Vazgeçildi; ders iptal olarak kaldı.</p></AssistantCard>;
  if (calendar.isLoading) return <AssistantCard><StudentHeading student={student} /><Loading>İptal edilen derslere bakıyorum…</Loading></AssistantCard>;
  if (calendar.isError) return <AssistantCard><StudentHeading student={student} /><ErrorLine>Takvim şu an getirilemedi.</ErrorLine></AssistantCard>;
  if (lessons.length === 0) {
    return (
      <AssistantCard>
        <StudentHeading student={student} />
        <p className="text-sm">{student.fullName} için son {DAYS_BACK} günde ve önümüzdeki {DAYS_AHEAD} günde iptal edilmiş ders yok.</p>
        {goCalendar}
      </AssistantCard>
    );
  }

  const requested = move?.sourceDate ? lessons.filter((lesson) => localDateKey(new Date(lesson.startAt)) === move.sourceDate) : [];
  const requestedMissing = Boolean(move?.sourceDate) && requested.length === 0;
  const lesson = lessons.find((item) => item.id === pickedId)
    ?? (requested.length === 1 ? requested[0] : !move?.sourceDate && lessons.length === 1 ? lessons[0] : undefined);

  const originalStart = lesson ? new Date(lesson.startAt) : null;
  const start = originalStart ? new Date(originalStart) : null;
  if (start && move?.targetTime) {
    const [hour, minute] = move.targetTime.split(":").map(Number);
    start.setHours(hour ?? 0, minute ?? 0, 0, 0);
  }
  const moved = Boolean(start && originalStart && start.getTime() !== originalStart.getTime());

  async function confirm() {
    if (!lesson || !start) return;
    setError(null);
    try {
      const result = await restore.mutateAsync({ lessonId: lesson.id, startAt: moved ? start.toISOString() : undefined });
      setDone(`${student.fullName} programa geri kondu: ${dayLabel(start)} ${hhmm(start)}, ${lesson.teacherName}.${result.makeupCreditRevoked ? " Telafi hakkı geri alındı." : ""}`);
    } catch (err) {
      setError(errorMessage(err, "Ders programa geri konamadı."));
    }
  }

  return (
    <AssistantCard>
      <StudentHeading student={student} />
      {requestedMissing && <WarningLine>{dayLabel(new Date(`${move!.sourceDate}T00:00:00`))} günü iptal edilmiş ders yok; iptal edilenler aşağıda.</WarningLine>}
      {(lessons.length > 1 || requestedMissing) && (
        <>
          <p className="text-sm">Hangi iptal edilen ders geri konsun?</p>
          <div className="flex flex-wrap gap-2">
            {lessons.map((item) => (
              <Choice key={item.id} selected={item.id === lesson?.id} onClick={() => { setPickedId(item.id); setError(null); }}>
                {dayLabel(new Date(item.startAt))} {hhmm(new Date(item.startAt))} · {item.instrumentName}
              </Choice>
            ))}
          </div>
        </>
      )}
      {lesson && start && originalStart && (
        <ConfirmBox
          title="İptal geri alınacak, ders yapılacak"
          rows={[
            { label: "Öğrenci", value: `${student.fullName} · ${lesson.instrumentName}` },
            { label: "Ders", value: `${dayLabel(start)} ${hhmm(start)}${moved ? ` (eski saati ${hhmm(originalStart)})` : ""}` },
            { label: "Öğretmen", value: lesson.teacherName },
          ]}
          note="İptalden doğan telafi hakkı varsa geri alınır; öğretmene bildirim gider. O saat dolduysa ders geri konmaz, nedeni burada yazar."
          confirmLabel="Onayla, dersi geri koy"
          pending={restore.isPending}
          onConfirm={() => void confirm()}
          onCancel={() => setCancelled(true)}
        />
      )}
      {error && <ErrorLine>{error}</ErrorLine>}
    </AssistantCard>
  );
}
