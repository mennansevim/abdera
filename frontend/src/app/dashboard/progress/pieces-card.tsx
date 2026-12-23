"use client";

import { useState } from "react";
import { Panel } from "@/components/ui";
import type { PieceInsight } from "@/lib/progress-analysis";
import { difficultyLabel, formatDate } from "./format";

const PIECE_PREVIEW_COUNT = 4;

// Öğrencinin repertuvarı. Eskiden üstünde üç sayı vardı (ders notu · eser · süreklilik): not sayısı
// ekranda dört yerde yazıyordu, "süreklilik" ise notu olan kaydın oranıydı ve hep %100 çıkıyordu.
export function PiecesCard({ pieces }: { pieces: PieceInsight[] }) {
  const [showAll, setShowAll] = useState(false);
  const visible = showAll ? pieces : pieces.slice(0, PIECE_PREVIEW_COUNT);

  return (
    <Panel flush title="Çalışılan eserler" meta={pieces.length || undefined}>
      <div className="px-4 py-1">
        {pieces.length ? (
          <>
            <ul className="divide-y divide-[var(--line)]">
              {visible.map((piece) => <PieceRow key={piece.title} piece={piece} />)}
            </ul>
            {pieces.length > PIECE_PREVIEW_COUNT && (
              <button type="button" onClick={() => setShowAll((value) => !value)} className="pressable min-h-11 text-xs font-bold text-[var(--brand-strong)]">
                {showAll ? "Daha az göster" : `Tüm eserler (${pieces.length})`}
              </button>
            )}
          </>
        ) : (
          <p className="py-3 text-xs leading-relaxed text-[var(--muted)]">Ders notuna eser adı eklendiğinde repertuvar burada listelenir.</p>
        )}
      </div>
    </Panel>
  );
}

export function DifficultyDots({ value }: { value: number | null }) {
  const filled = value ? Math.round(value) : 0;
  return (
    <span className="inline-flex shrink-0 items-center gap-0.5" role="img" aria-label={value ? `Zorluk ${value.toFixed(1).replace(".0", "")}/5 · ${difficultyLabel(value)}` : "Zorluk belirtilmedi"}>
      {[1, 2, 3, 4, 5].map((step) => (
        <span key={step} className={`h-1.5 w-1.5 rounded-full ${step <= filled ? "bg-[var(--brand)]" : "bg-[var(--line)]"}`} />
      ))}
    </span>
  );
}

function PieceRow({ piece }: { piece: PieceInsight }) {
  const suggested = piece.difficultySource === "assistant";
  return (
    <li className="flex items-center gap-3 py-2.5">
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold">{piece.title}</p>
        <p className="mt-0.5 text-xs text-[var(--muted)]">{piece.appearances} ders · son {formatDate(piece.latestAt, true)}</p>
      </div>
      <div className="shrink-0 text-right" title={piece.difficultyReason}>
        <DifficultyDots value={piece.averageDifficulty} />
        <p className="mt-1 text-[.75rem] font-semibold text-[var(--muted)]">{difficultyLabel(piece.averageDifficulty)}{suggested && " · öneri"}</p>
      </div>
    </li>
  );
}
