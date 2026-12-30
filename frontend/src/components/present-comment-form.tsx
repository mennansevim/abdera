"use client";

import { useState } from "react";
import { AutoGrowTextarea } from "./auto-grow-textarea";

// docs/10-decisions.md AN11 - kullanıcı isteği: "öğrenci yorumunu zorunlu kıl, öğretmenler yorum
// yazmak zorundalar kaydetmek için" (Geldi seçilince). Tek dokunuşla Geldi işlenen yerlerde (haftalık
// kart, bildirim zili) Geldi önce bu kısa formu açar; yorum yazılmadan kaydedilmez. Sunucu da aynı
// kuralı uygular (MarkAttendance.cs). Yorum hem yoklamaya hem ders notuna yazılır.
export function PresentCommentForm({ studentName, pending, onSubmit, onCancel }: {
  studentName?: string;
  pending: boolean;
  onSubmit: (note: string) => void;
  onCancel: () => void;
}) {
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  function submit() {
    const trimmed = note.trim();
    if (!trimmed) {
      setError("Geldi olarak kaydetmek için öğrenci hakkında yorum yazmalısın.");
      return;
    }
    setError(null);
    onSubmit(trimmed);
  }

  return (
    <div className="mt-2 space-y-2 rounded-xl border border-[color:var(--success)] bg-[var(--success-soft)]/40 p-2.5">
      <label className="block">
        <span className="text-meta mb-1 block font-bold">{studentName ? `${studentName} hakkında yorum` : "Öğrenci hakkında yorum"} <span className="font-medium">· zorunlu</span></span>
        <AutoGrowTextarea value={note} onChange={(event) => setNote(event.target.value)} rows={2} autoFocus placeholder="Dersteki ilerleme, dikkat edilmesi gerekenler…" className="field text-xs" />
      </label>
      {error && <p role="alert" className="text-[.75rem] font-semibold text-[var(--danger-strong)]">{error}</p>}
      <div className="flex items-center gap-2">
        <button type="button" onClick={submit} disabled={pending} className="btn btn-primary">{pending ? "Kaydediliyor…" : "Geldi olarak kaydet"}</button>
        <button type="button" onClick={onCancel} disabled={pending} className="btn btn-quiet">Vazgeç</button>
      </div>
    </div>
  );
}
