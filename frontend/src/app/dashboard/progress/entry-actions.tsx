"use client";

import { useEffect, useState } from "react";
import { ApiError } from "@/lib/api";
import { useDeleteLessonNote, useRevokeParentComment, useSetParentComment, type ProgressEntry } from "@/lib/progress";
import { AutoGrowTextarea } from "@/components/auto-grow-textarea";

// Öğretmen gelişim ekranında yalnızca kendi notlarını görür (StudentProgress kapsamı), bu
// yüzden her kayıtta silme gösterilebilir; sunucu ayrıca notun sahibini doğrular.
export function DeleteNoteButton({ entry, studentId }: { entry: ProgressEntry; studentId: string }) {
  const deleteNote = useDeleteLessonNote(studentId);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    const warning = entry.parentCommentApprovedAt
      ? "Bu ders notu ve veliye açılmış yorumu kalıcı olarak silinecek. Onaylıyor musun?"
      : "Bu ders notu kalıcı olarak silinecek. Onaylıyor musun?";
    if (!window.confirm(warning)) return;
    setError(null);
    try {
      await deleteNote.mutateAsync(entry.id);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail ?? err.title : "Ders notu silinemedi.");
    }
  }

  return <div className="flex flex-wrap items-center justify-end gap-2">
    {error && <p role="alert" className="text-xs font-semibold text-[var(--danger-strong)]">{error}</p>}
    <button type="button" onClick={() => void remove()} disabled={deleteNote.isPending} className="min-h-11 px-1 text-xs font-bold text-[var(--danger-strong)] disabled:opacity-50">
      {deleteNote.isPending ? "Siliniyor…" : "Notu sil"}
    </button>
  </div>;
}

export function ParentCommentEditor({ entry, studentId }: { entry: ProgressEntry; studentId: string }) {
  const setComment = useSetParentComment(studentId);
  const revokeComment = useRevokeParentComment(studentId);
  const [open, setOpen] = useState(false);
  const draftKey = `abdera:parent-comment-draft:${entry.id}`;
  const initialComment = entry.parentComment ?? "";
  const [comment, setCommentValue] = useState(() => {
    if (typeof window === "undefined") return initialComment;
    return window.sessionStorage.getItem(draftKey) ?? initialComment;
  });
  const [error, setError] = useState<string | null>(null);
  const dirty = comment !== initialComment;

  useEffect(() => {
    if (!dirty) return;
    window.sessionStorage.setItem(draftKey, comment);
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [comment, dirty, draftKey]);

  async function save(approve: boolean) {
    setError(null);
    try {
      await setComment.mutateAsync({ noteId: entry.id, parentComment: comment, approve });
      window.sessionStorage.removeItem(draftKey);
      setOpen(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail ?? err.title : "Veli yorumu kaydedilemedi.");
    }
  }

  const status = entry.parentCommentApprovedAt
    ? { text: "Onaylandı ve veliye görünür", dot: "bg-[var(--success)]" }
    : entry.parentComment
      ? { text: "Taslak — veliye görünmez", dot: "bg-[var(--warning)]" }
      : dirty
        ? { text: "Kaydedilmemiş taslak bu cihazda korunuyor", dot: "bg-[var(--warning)]" }
        : { text: "Henüz hazırlanmadı", dot: "bg-[var(--line)]" };

  return <div className="mt-3 border-t border-dashed border-[var(--line)] pt-2">
    <div className="flex items-center justify-between gap-2">
      <p className="flex min-w-0 items-center gap-2 text-xs"><span aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${status.dot}`} /><span className="font-bold">Veli yorumu</span><span className="truncate text-[var(--muted)]">{status.text}</span></p>
      <button type="button" onClick={() => setOpen((value) => !value)} aria-expanded={open} className="pressable min-h-11 shrink-0 rounded-lg px-2 text-xs font-bold text-[var(--brand-strong)]">{open ? "Kapat" : entry.parentComment || dirty ? "Düzenle" : "Yorum hazırla"}</button>
    </div>
    {!open && entry.parentComment && <p className="line-clamp-3 whitespace-pre-line pl-4 text-sm leading-relaxed text-[var(--muted)]">{entry.parentComment}</p>}
    {open && <div className="mt-1 space-y-2">
      <AutoGrowTextarea value={comment} onChange={(event) => setCommentValue(event.target.value)} rows={3} className="field text-sm" placeholder="Ham notu veliye uygun, yapıcı bir yorum olarak düzenleyin." />
      <div className="sticky bottom-0 z-10 -mx-4 grid grid-cols-2 gap-2 border-t border-[var(--line)] bg-[var(--surface)] px-4 pb-[max(.5rem,env(safe-area-inset-bottom))] pt-2 sm:static sm:mx-0 sm:flex sm:justify-end sm:border-0 sm:p-0">
        <button type="button" onClick={() => void save(false)} disabled={setComment.isPending || !comment.trim()} className="btn btn-quiet">Taslak kaydet</button>
        <button type="button" onClick={() => void save(true)} disabled={setComment.isPending || !comment.trim()} className="btn btn-primary">Onayla ve veliye aç</button>
      </div>
      {error && <p role="alert" className="text-xs font-semibold text-[var(--danger-strong)]">{error}</p>}
    </div>}
    {entry.parentCommentApprovedAt && !open && <button type="button" onClick={() => void revokeComment.mutateAsync(entry.id)} disabled={revokeComment.isPending} className="min-h-11 text-xs font-bold text-[var(--danger-strong)] underline">Veli görünürlüğünü geri çek</button>}
  </div>;
}
