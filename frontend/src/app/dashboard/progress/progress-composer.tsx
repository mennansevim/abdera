"use client";

import { useState, type FormEvent } from "react";
import { QuickNoteBar, type QuickNotePatch } from "@/components/quick-note-bar";
import { FormActions, FormMessage } from "@/components/ui";
import { ApiError } from "@/lib/api";
import { useCreateProgressNote } from "@/lib/progress";
import type { CalendarLesson } from "@/lib/scheduling";
import { formatDate, formatTime } from "./format";
import { AutoGrowTextarea } from "@/components/auto-grow-textarea";

export function ProgressComposer({ studentId, lessons, onClose }: { studentId: string; lessons: CalendarLesson[]; onClose: () => void }) {
  const createNote = useCreateProgressNote(studentId);
  // Liste gelecek dersleri de içerir (yeniden eskiye); not çoğunlukla az önce biten derse yazılır,
  // o yüzden en son başlamış ders seçili gelir.
  const [lessonId, setLessonId] = useState(() => (lessons.find((lesson) => new Date(lesson.startAt) <= new Date()) ?? lessons[0])?.id ?? "");
  const [practiced, setPracticed] = useState("");
  const [note, setNote] = useState("");
  const [homework, setHomework] = useState("");
  const [nextGoal, setNextGoal] = useState("");
  const [rating, setRating] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const activeLessonId = lessonId || lessons[0]?.id || "";

  function applyQuick(patch: QuickNotePatch) {
    if (patch.note !== undefined) setNote(patch.note);
    if (patch.practiced !== undefined) setPracticed(patch.practiced);
    if (patch.homework !== undefined) setHomework(patch.homework);
    if (patch.nextGoal !== undefined) setNextGoal(patch.nextGoal);
    if (patch.rating !== undefined) setRating(patch.rating);
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!activeLessonId) { setError("Notu bağlamak için bir ders seçmelisin."); return; }
    if (!note && !practiced && !homework && !nextGoal) { setError("En az bir gelişim alanı doldurmalısın."); return; }
    setError(null);
    try {
      await createNote.mutateAsync({ lessonId: activeLessonId, practiced: practiced || undefined, note: note || undefined, homework: homework || undefined, nextGoal: nextGoal || undefined, rating: rating ?? undefined });
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.detail ?? err.title : "Gelişim notu kaydedilemedi.");
    }
  }

  return <form onSubmit={handleSubmit}>
    {!lessons.length ? <p className="text-sm text-[var(--muted)]">Bu öğrenci için yakın tarihli ders bulunamadı. Önce takvimden bir ders oluşturmalısın.</p> : <div className="grid gap-3.5">
      <label className="form-label sm:max-w-md">Ders<select value={activeLessonId} onChange={(event) => setLessonId(event.target.value)} className="field text-sm">{lessons.map((lesson) => <option key={lesson.id} value={lesson.id}>{formatDate(lesson.startAt, true)} · {formatTime(lesson.startAt)} · {lesson.instrumentName}</option>)}</select></label>
      <QuickNoteBar key={activeLessonId} lessonId={activeLessonId} draft={{ note, practiced, homework, nextGoal, rating }} onApply={applyQuick} />
      <label className="form-label"><span>Ne çalışıldı?</span><AutoGrowTextarea rows={1} value={practiced} onChange={(event) => setPracticed(event.target.value)} className="field text-sm" placeholder="Örn. Sol majör gam, legato" /></label>
      <label className="form-label rounded-xl border border-[var(--line)] bg-[var(--surface-muted)]/55 p-3"><span>Öğretmen notu <span className="font-medium">· yalnızca okul ekibi görür</span></span><AutoGrowTextarea value={note} onChange={(event) => setNote(event.target.value)} rows={3} className="field bg-white text-sm" placeholder="Bugünkü ilerleme, güçlü taraflar ve dikkat edilmesi gerekenler…" /><span className="text-meta mt-1.5 block">Bu alan veli portalına gönderilmez. Veliye paylaşılacak metin, kayıt sonrasında ayrı olarak hazırlanır ve onaylanır.</span></label>
      <div className="grid gap-3 sm:grid-cols-2"><label className="form-label"><span>Ödev</span><AutoGrowTextarea value={homework} onChange={(event) => setHomework(event.target.value)} rows={2} className="field text-sm" placeholder="Bir sonraki derse kadar" /></label><label className="form-label"><span>Sonraki hedef</span><AutoGrowTextarea value={nextGoal} onChange={(event) => setNextGoal(event.target.value)} rows={2} className="field text-sm" placeholder="Bir sonraki odak" /></label></div>
      {error && <FormMessage tone="error">{error}</FormMessage>}
      <FormActions onCancel={onClose} submitLabel="Gelişim notunu kaydet" pending={createNote.isPending} disabled={!lessons.length} />
    </div>}
  </form>;
}
