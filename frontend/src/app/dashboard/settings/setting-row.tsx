"use client";

import Link from "next/link";
import { useEffect, useRef, type ReactNode } from "react";
import { Icon, type IconName } from "@/components/icons";

// Ayarlar'ın iki satır kalıbı (docs/10-decisions.md BF1): değeri yerinde değişen satır ve ayrı
// sayfa açan satır. İkisi de şu anki değeri/durumu gösterir, form istenmeden açılmaz.

export function EditableRow({ leading, label, value, message, editLabel = "Değiştir", open, onOpenChange, children }: {
  leading?: ReactNode;
  label: ReactNode;
  value?: ReactNode;
  message?: string | null;
  editLabel?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  const buttonRef = useRef<HTMLButtonElement>(null);

  // Form kaydedilip kapanınca içindeki odak kaybolur; klavye kullanan kişi satırda kalsın.
  // Başka bir satırın formu açıldığı için kapandıysa odak oradadır, geri çalınmaz.
  const wasOpen = useRef(open);
  useEffect(() => {
    if (wasOpen.current && !open && document.activeElement === document.body) buttonRef.current?.focus();
    wasOpen.current = open;
  }, [open]);

  return (
    <div>
      <div className="flex min-h-14 items-center gap-3 px-4 py-2.5">
        {leading}
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-bold">{label}</p>
          {value && <div className="text-meta break-words">{value}</div>}
          {message && <p role="status" className="text-meta font-semibold text-[var(--success-strong)]">{message}</p>}
        </div>
        <button ref={buttonRef} type="button" aria-expanded={open} onClick={() => onOpenChange(!open)} className="btn btn-quiet shrink-0">
          {open ? "Vazgeç" : editLabel}
        </button>
      </div>
      {open && <div className="px-4 pb-4 pt-1">{children}</div>}
    </div>
  );
}

export function LinkRow({ href, icon, label, status, badge }: { href: string; icon: IconName; label: string; status?: ReactNode; badge?: ReactNode }) {
  return (
    <Link href={href} className="pressable flex min-h-14 items-center gap-3 px-4 py-2.5 hover:bg-[var(--surface-muted)] focus-visible:outline-offset-[-2px]">
      <Icon name={icon} className="h-5 w-5 shrink-0 text-[var(--muted)]" />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-bold">{label}</span>
        {status && <span className="text-meta block">{status}</span>}
      </span>
      {badge}
      <Icon name="chevron" className="h-4 w-4 shrink-0 text-[var(--muted)]" />
    </Link>
  );
}
