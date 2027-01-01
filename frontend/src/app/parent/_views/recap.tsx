"use client";

import { useState } from "react";
import { Icon } from "@/components/icons";
import { StoryPlayer } from "@/components/story-player";
import { FormMessage, Modal } from "@/components/ui";
import { recapFile, shareRecapFiles, useGuardianRecapAvailability, useGuardianStudentRecap } from "@/lib/recap";
import {
  DEFAULT_TEMPLATE, periodLabel, recapColors, recapImageUrl, RECAP_PALETTE_CHOICES, RECAP_TEMPLATES, SCHOOL_COLOR, studentSlides,
  type RecapPalette, type RecapTemplate,
} from "@/lib/recap-slides";
import { LoadError } from "./shared";

// Çocuğun yıl özeti (docs/10-decisions.md BL4): okul dönemi açınca ve çocuğun o dönemde dersi varsa görünür.
export function RecapCard({ studentId }: { studentId: string }) {
  const { data } = useGuardianRecapAvailability();
  const [open, setOpen] = useState(false);
  if (!data?.period || !data.studentIds.includes(studentId)) return null;

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="app-card pressable mt-3 flex min-h-16 w-full items-center gap-3 px-4 py-3 text-left">
        <span aria-hidden className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[var(--brand-soft)] text-[var(--brand-strong)]"><Icon name="sparkles" className="h-5 w-5" /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-base font-bold">{periodLabel(data.period)} özeti</span>
          <span className="block text-sm text-[var(--muted)]">Kareleri izle, beğendiğini paylaş.</span>
        </span>
        <Icon name="chevron" className="h-4 w-4 shrink-0 text-[var(--muted)]" />
      </button>
      <Modal open={open} title={`${periodLabel(data.period)} özeti`} onClose={() => setOpen(false)} size="sm">
        <RecapViewer studentId={studentId} />
      </Modal>
    </>
  );
}

function RecapViewer({ studentId }: { studentId: string }) {
  const recap = useGuardianStudentRecap(studentId);
  const [template, setTemplate] = useState<RecapTemplate>(DEFAULT_TEMPLATE);
  const [palette, setPalette] = useState<RecapPalette>("seker");
  const [index, setIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "error" | "success"; text: string } | null>(null);

  if (recap.isError) return <LoadError message="Özet yüklenemedi" onRetry={recap.refetch} />;
  if (!recap.data) return <div className="skeleton mx-auto aspect-[9/16] w-full max-w-[22rem] rounded-3xl" />;

  const period = recap.data.period.key;
  const frames = studentSlides(recap.data, template, false).map((slide) => ({
    key: slide.key, label: slide.label,
    src: recapImageUrl({ scope: "student", studentId, period, template, palette, hideName: false, forGuardian: true }, slide.key),
  }));
  if (frames.length === 0) return <p className="text-sm text-[var(--muted)]">Bu dönemde ders yok.</p>;
  const position = Math.min(index, frames.length - 1);
  const current = frames[position]!;

  async function share() {
    setBusy(true);
    setMessage(null);
    try {
      const result = await shareRecapFiles([await recapFile(current.src, `yil-ozeti-${period}-${current.key}.png`)]);
      if (result === "downloaded") setMessage({ tone: "success", text: "Kare indirildi." });
    } catch {
      setMessage({ tone: "error", text: "Kare hazırlanamadı. Bağlantını kontrol edip tekrar dene." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* Paylaş düğmesi kaydırmadan görünsün: kare ekran yüksekliğine göre küçülür. */}
      <div className="mx-auto max-w-[calc((100dvh-15rem)*9/16)]">
        <StoryPlayer frames={frames} index={position} onIndexChange={(next) => { setIndex(next); setMessage(null); }} />
      </div>
      <button type="button" disabled={busy} onClick={share} className="btn btn-primary min-h-12 w-full">
        <Icon name="download" className="h-4 w-4" />
        {busy ? "Hazırlanıyor" : <><span className="pointer-coarse:hidden">Bu kareyi indir</span><span className="hidden pointer-coarse:inline">Bu kareyi paylaş</span></>}
      </button>
      {message && <FormMessage tone={message.tone}>{message.text}</FormMessage>}
      <div role="group" aria-label="Şablon" className="grid grid-cols-4 gap-2">
        {RECAP_TEMPLATES.map((item) => (
          <button key={item.key} type="button" aria-pressed={item.key === template} onClick={() => setTemplate(item.key)} className={`pressable min-h-11 rounded-xl border-2 text-sm font-semibold ${item.key === template ? "border-[var(--brand)]" : "border-[var(--line)]"}`}>
            {item.name}
          </button>
        ))}
      </div>
      <div role="group" aria-label="Renk" className="flex justify-between gap-2">
        {RECAP_PALETTE_CHOICES.map((item) => {
          const colors = recapColors(item.key, SCHOOL_COLOR);
          return (
            <button key={item.key} type="button" aria-label={item.name} aria-pressed={item.key === palette} onClick={() => setPalette(item.key)} className={`pressable grid h-12 w-12 place-items-center rounded-full border-[3px] ${item.key === palette ? "border-[var(--brand-strong)]" : "border-[var(--line)]"}`} style={{ background: colors.bg }}>
              <span aria-hidden className="h-4 w-4 rounded-full" style={{ background: colors.a }} />
            </button>
          );
        })}
      </div>
    </div>
  );
}
