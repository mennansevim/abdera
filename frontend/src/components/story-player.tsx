"use client";

import { useCallback, useEffect, useState } from "react";
import { Icon } from "@/components/icons";

export interface StoryFrame { key: string; label: string; src: string }

const FRAME_MS = 5000;

// Kareleri telefondaki story gibi oynatır. `index` dışarıdan yönetilir: küçük resme dokununca o kare açılır.
// Hareket azaltma tercihinde kendiliğinden ilerlemez.
export function StoryPlayer({ frames, index, onIndexChange }: { frames: StoryFrame[]; index: number; onIndexChange: (index: number) => void }) {
  const [playing, setPlaying] = useState(false);
  const [loaded, setLoaded] = useState<Record<string, true>>({});
  const [failed, setFailed] = useState<string | null>(null);
  const last = frames.length - 1;
  const current = frames[index];
  const ready = Boolean(loaded[current.src]);

  const go = useCallback((next: number) => onIndexChange(Math.max(0, Math.min(last, next))), [last, onIndexChange]);

  useEffect(() => {
    if (!playing || !ready) return;
    const timer = window.setTimeout(() => (index >= last ? setPlaying(false) : go(index + 1)), FRAME_MS);
    return () => window.clearTimeout(timer);
  }, [playing, ready, index, last, go]);

  return (
    <div
      role="group"
      aria-label="Yıl özeti önizlemesi"
      tabIndex={0}
      onKeyDown={(event) => {
        if (event.key === "ArrowRight") { event.preventDefault(); go(index + 1); }
        if (event.key === "ArrowLeft") { event.preventDefault(); go(index - 1); }
      }}
      className="relative mx-auto aspect-[9/16] w-full max-w-[22rem] overflow-hidden rounded-3xl bg-[var(--surface-muted)] shadow-lg"
    >
      {!ready && failed !== current.src && <div className="skeleton absolute inset-0" />}
      {failed === current.src && <p className="absolute inset-0 grid place-items-center p-8 text-center text-sm font-semibold">Bu kare hazırlanamadı. Sayfayı yenileyip tekrar dene.</p>}
      {frames.map((frame, i) => Math.abs(i - index) <= 1 && (
        // eslint-disable-next-line @next/next/no-img-element -- görseli kendi rotamız üretir, yeniden boyutlanmaz
        <img
          key={frame.src}
          src={frame.src}
          alt={i === index ? `${frame.label} karesi` : ""}
          aria-hidden={i !== index}
          onLoad={() => setLoaded((value) => ({ ...value, [frame.src]: true }))}
          onError={() => setFailed(frame.src)}
          className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-300 motion-reduce:transition-none ${i === index && loaded[frame.src] ? "opacity-100" : "opacity-0"}`}
        />
      ))}

      <div className="absolute inset-x-3 top-3 flex gap-1" aria-hidden>
        {frames.map((frame, i) => (
          <span key={frame.key} className="h-1 flex-1 overflow-hidden rounded-full bg-black/25">
            <span
              key={i === index ? `${index}-${playing}-${ready}` : "still"}
              className={`block h-full rounded-full bg-white ${i === index && playing && ready ? "story-progress" : ""}`}
              style={{ width: i < index || (i === index && !playing) ? "100%" : i > index ? "0%" : undefined, animationDuration: `${FRAME_MS}ms` }}
            />
          </span>
        ))}
      </div>

      <button type="button" aria-label="Önceki kare" disabled={index === 0} onClick={() => go(index - 1)} className="absolute inset-y-12 left-0 w-1/3 focus-visible:outline-offset-[-4px]" />
      <button type="button" aria-label="Sonraki kare" disabled={index === last} onClick={() => go(index + 1)} className="absolute inset-y-12 right-0 w-2/3 focus-visible:outline-offset-[-4px]" />
      <button
        type="button"
        aria-label={playing ? "Durdur" : "Oynat"}
        onClick={() => { if (!playing && index === last) go(0); setPlaying(!playing); }}
        className="absolute bottom-3 right-3 grid h-11 w-11 place-items-center rounded-full bg-black/45 text-white"
      >
        <Icon name={playing ? "pause" : "play"} className="h-4 w-4" />
      </button>
    </div>
  );
}
