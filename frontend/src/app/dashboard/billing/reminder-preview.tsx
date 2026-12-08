"use client";

import { Icon } from "@/components/icons";
import { Modal } from "@/components/ui";
import { ApiError } from "@/lib/api";
import { PAYMENT_REMINDER_OUTCOME_TEXT, usePaymentReminderPreview, useSendPaymentReminder } from "@/lib/billing";

const LAST_STATUS_TEXT: Record<string, string> = {
  Pending: "Bu aidat için bir hatırlatma zaten gönderim sırasında.",
  Processing: "Bu aidat için bir hatırlatma şu an gönderiliyor.",
  Failed: "Bu aidat için önceki hatırlatma gönderilemedi.",
};

// WhatsApp düğmesi doğrudan göndermez: veliye gidecek metnin doldurulmuş hali önce gösterilir,
// yönetici "Gönder" deyince tek gönderim yolu (POST /send-reminder) çalışır.
export function ReminderPreviewModal({ receivableId, studentName, onClose, onDone }: {
  receivableId: string;
  studentName: string;
  onClose: () => void;
  onDone: (text: string, ok: boolean) => void;
}) {
  const { data, isLoading, isError, error } = usePaymentReminderPreview(receivableId);
  const send = useSendPaymentReminder();

  async function confirm() {
    try {
      const result = await send.mutateAsync(receivableId);
      onDone(PAYMENT_REMINDER_OUTCOME_TEXT[result.outcome], result.scheduled);
    } catch (err) {
      onDone(err instanceof ApiError ? (err.detail ?? err.title) : "Hatırlatma gönderilemedi.", false);
    }
  }

  const lastNote = data?.lastStatus === "Sent" && data.lastSentAt
    ? `Bu aidat için son hatırlatma ${new Date(data.lastSentAt).toLocaleString("tr-TR", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })} tarihinde gönderildi.`
    : data?.lastStatus ? LAST_STATUS_TEXT[data.lastStatus] : undefined;
  const alreadyQueued = data?.lastStatus === "Pending" || data?.lastStatus === "Processing";
  const canSend = !!data && !data.blocker && !!data.body && !alreadyQueued;

  return <Modal open size="sm" title="Aidat hatırlatması" description={studentName} onClose={onClose}>
    <div className="space-y-3">
      {isLoading && <div className="space-y-2">{[0, 1, 2].map((index) => <div key={index} className="skeleton h-5 rounded" />)}</div>}
      {isError && <p role="alert" className="rounded-xl bg-[var(--danger-soft)] px-3 py-2 text-sm font-medium text-[var(--danger-strong)]">{error instanceof ApiError ? (error.detail ?? error.title) : "Önizleme yüklenemedi."}</p>}

      {data?.guardianName && <p className="text-sm">
        <span className="text-meta">Alıcı: </span>
        <strong>{data.guardianName}</strong>
        {data.recipientPhoneNumber && <span className="text-meta tabular-nums"> · {data.recipientPhoneNumber}</span>}
      </p>}

      {data?.body && <div className="rounded-2xl rounded-tl-sm bg-[#dcf8c6] px-3.5 py-3 text-sm leading-relaxed whitespace-pre-wrap text-[#1f2c24] shadow-sm">
        {data.body}
      </div>}

      {data?.blocker && <p role="alert" className="rounded-xl bg-[var(--danger-soft)] px-3 py-2 text-sm font-medium text-[var(--danger-strong)]">{data.blocker}</p>}
      {lastNote && <p className="text-meta text-xs">{lastNote}</p>}
      {canSend && <p className="text-meta text-xs">Sessiz saatteyse mesaj sabah pencere açılınca gider.</p>}

      <div className="flex justify-end gap-2 pt-1">
        <button type="button" onClick={onClose} className="btn btn-quiet">Vazgeç</button>
        <button type="button" onClick={confirm} disabled={!canSend || send.isPending} className="btn btn-primary gap-1.5">
          <Icon name="whatsapp" className="h-4 w-4" />
          {send.isPending ? "Gönderiliyor…" : "WhatsApp ile gönder"}
        </button>
      </div>
    </div>
  </Modal>;
}
