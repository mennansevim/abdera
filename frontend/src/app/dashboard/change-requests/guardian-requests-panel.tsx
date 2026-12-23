"use client";

import { useState } from "react";
import { Icon } from "@/components/icons";
import { EmptyState, Modal, Panel } from "@/components/ui";
import { errorMessage } from "@/lib/api";
import { useDecideGuardianRequest, usePendingGuardianRequests, type PendingGuardianRequest } from "@/lib/guardian-requests";

function formatMoment(value: string) {
  return new Date(value).toLocaleString("tr-TR", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
}

// Hakkın bitişi hariç sınırdır; olduğu gibi yazılırsa bir gün fazla görünür.
function lastDay(expiresAt: string) {
  return new Date(new Date(expiresAt).getTime() - 1).toLocaleDateString("tr-TR", { day: "numeric", month: "long" });
}

function consequence(request: PendingGuardianRequest) {
  if (request.kind === "Makeup") return `Onaylarsan telafi dersi takvime eklenir${request.makeupExpiresAt ? ` · hak ${lastDay(request.makeupExpiresAt)} gününe kadar geçerli` : ""}`;
  return request.earnsMakeupCredit
    ? "Onaylarsan ders iptal olur, telafi hakkı doğar"
    : "Onaylarsan ders iptal olur, telafi hakkı doğmaz (24 saat kuralı)";
}

// Velinin portaldan açtığı ders iptali ve telafi saati talepleri (docs/10-decisions.md BI).
export function GuardianRequestsPanel() {
  const { data: requests, isLoading, isError } = usePendingGuardianRequests();
  const decide = useDecideGuardianRequest();
  const [error, setError] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<PendingGuardianRequest | null>(null);
  const [note, setNote] = useState("");

  async function run(requestId: string, decision: "approve" | "reject", decisionNote?: string) {
    setError(null);
    try {
      await decide.mutateAsync({ requestId, decision, note: decisionNote });
    } catch (err) {
      setError(errorMessage(err, decision === "approve" ? "Onaylanamadı." : "Reddedilemedi."));
    }
    setRejecting(null);
    setNote("");
  }

  return (
    <Panel flush title="Veli talepleri" meta={requests ? `${requests.length} bekleyen` : undefined}>
      {error && <p role="alert" className="m-3 rounded-xl bg-[var(--danger-soft)] px-3 py-2 text-xs font-medium text-[var(--danger-strong)]">{error}</p>}
      {isLoading && <div className="space-y-2 p-4">{Array.from({ length: 2 }, (_, index) => <div key={index} className="skeleton h-12 rounded-lg" />)}</div>}
      {isError && <p role="alert" className="px-4 py-3 text-sm text-[var(--danger-strong)]">Veli talepleri yüklenemedi.</p>}
      {requests?.length === 0 && <EmptyState icon="calendar" title="Bekleyen veli talebi yok" />}
      <ul className="divide-y divide-[var(--line)]">
        {requests?.map((request) => (
          <li key={request.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5">
            <div className="min-w-0 basis-full text-sm sm:flex-1 sm:basis-0">
              <p className="font-bold">{request.studentName} <span className="font-semibold text-[var(--muted)]">· {request.kind === "Cancel" ? "ders iptali" : "telafi saati"}</span></p>
              <p className="mt-0.5 text-xs font-bold">{formatMoment(request.startAt)}</p>
              <p className="text-meta">{request.instrumentName} · {request.teacherName}</p>
              {request.problem
                ? <p className="mt-1 text-xs font-bold text-[var(--danger-strong)]">{request.problem} Onaylanamaz, veliye bilgi verip reddedebilirsin.</p>
                : <p className="mt-1 text-xs">{consequence(request)}</p>}
              {request.note && <p className="mt-1 break-words rounded-lg bg-[var(--surface-muted)] px-3 py-1.5 text-xs">{request.note}</p>}
              <p className="text-meta mt-1">{request.guardianName} · {new Date(request.createdAt).toLocaleString("tr-TR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</p>
            </div>
            <div className="flex shrink-0 gap-1.5">
              <button type="button" onClick={() => run(request.id, "approve")} disabled={decide.isPending || !!request.problem} className="btn btn-primary px-3 text-xs">
                <Icon name="check" className="h-4 w-4" /> Onayla
              </button>
              <button type="button" onClick={() => setRejecting(request)} disabled={decide.isPending} className="btn btn-quiet px-3 text-xs">
                <Icon name="x" className="h-4 w-4" /> Reddet
              </button>
            </div>
          </li>
        ))}
      </ul>

      <Modal open={rejecting !== null} title="Talebi reddet" description={rejecting ? `${rejecting.studentName} · ${formatMoment(rejecting.startAt)}` : undefined} onClose={() => setRejecting(null)} size="sm">
        {rejecting && (
          <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void run(rejecting.id, "reject", note); }}>
            <label className="block text-xs font-semibold text-[var(--muted)]">Veliye not (isteğe bağlı)
              <textarea value={note} onChange={(event) => setNote(event.target.value)} maxLength={300} rows={3} autoFocus placeholder="Ör. bu saat doldu, cuma 17:00 uygun" className="field mt-1 resize-y" />
            </label>
            <p className="text-meta">Veli yanıtı ve notu portalında görür; WhatsApp mesajı gitmez.</p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setRejecting(null)} className="btn btn-quiet">Vazgeç</button>
              <button type="submit" disabled={decide.isPending} className="btn bg-[var(--danger-strong)] text-white">{decide.isPending ? "Reddediliyor…" : "Reddet"}</button>
            </div>
          </form>
        )}
      </Modal>
    </Panel>
  );
}
