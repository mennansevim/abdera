"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { TermReportFactsView } from "@/components/term-report-facts";
import { FormMessage, Modal, Panel } from "@/components/ui";
import { ApiError } from "@/lib/api";
import {
  TERM_REPORT_COMMENT_MAX_LENGTH,
  usePublishTermReport,
  useSaveTermReport,
  useTermReport,
  useTermReports,
  useUnpublishTermReport,
  type TermReportRow,
} from "@/lib/term-reports";
import { AutoGrowTextarea } from "@/components/auto-grow-textarea";

// Dönem karnesi (issue #15, docs/10-decisions.md Z). Öğretmen kendi kurs kayıtlarının karnesini
// buradan yazar ve yayınlar; yönetici tüm okulun ilerlemesini görür. Yorumu öğretmen yazar -
// yapay zekâ taslağı yok (kullanıcı kararı). Yayınlanan karne yalnızca veli portalında görünür.
//
// Kart seçili öğrencinin bu dönemki karnesini gösterir; okulun tamamı (ve önceki dönem) "Tüm
// karneler" penceresindedir. Eskiden okul geneli liste tek öğrencinin sayfasının ortasında
// duruyordu (BD3).
export function TermReportsCard({ studentId, isAdmin }: { studentId: string; isAdmin: boolean }) {
  const { data, isLoading, isError } = useTermReports(null);
  const [showAll, setShowAll] = useState(false);
  const [listTerm, setListTerm] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ row: TermReportRow; term: string } | null>(null);

  if (isLoading) return <div className="skeleton h-28 rounded-2xl" aria-label="Dönem karneleri yükleniyor" />;
  if (isError || !data) return null;

  const rows = data.rows.filter((row) => row.studentId === studentId);

  return (
    <Panel flush title="Dönem karnesi" meta={data.term.label}
      footer={
        <div className="flex items-center justify-between gap-2">
          <span className="text-meta">Tüm öğrenciler: {data.publishedCount}/{data.rows.length} yayında{data.draftCount ? ` · ${data.draftCount} taslak` : ""}</span>
          <button type="button" onClick={() => setShowAll(true)} className="pressable min-h-9 shrink-0 text-xs font-bold text-[var(--brand-strong)] pointer-coarse:min-h-11">Tüm karneler</button>
        </div>
      }
    >
      {rows.length ? (
        <ul className="divide-y divide-[var(--line)]">
          {rows.map((row) => (
            <li key={row.enrollmentId}>
              <ReportRow row={row} title={row.instrumentName} subtitle={isAdmin ? row.teacherName : undefined} onOpen={() => setEditing({ row, term: data.term.key })} />
            </li>
          ))}
        </ul>
      ) : <p className="px-4 py-3 text-xs leading-relaxed text-[var(--muted)]">Bu dönem karne yazılacak kurs kaydı yok.</p>}

      {/* Karne açılınca liste kapanır, karne kapanınca kaldığı yerden geri gelir. */}
      <Modal open={showAll && !editing} title="Dönem karneleri" description="Yayınlanan karne veli portalında görünür." onClose={() => { setShowAll(false); setListTerm(null); }}>
        <AllReports term={listTerm} onTerm={setListTerm} isAdmin={isAdmin} onOpen={(row, term) => setEditing({ row, term })} />
      </Modal>
      {editing && (
        <Modal open title={`${editing.row.studentName} · ${editing.row.instrumentName}`} onClose={() => setEditing(null)}>
          <TermReportEditor enrollmentId={editing.row.enrollmentId} term={editing.term} />
        </Modal>
      )}
    </Panel>
  );
}

function AllReports({ term, onTerm, isAdmin, onOpen }: { term: string | null; onTerm: (term: string | null) => void; isAdmin: boolean; onOpen: (row: TermReportRow, term: string) => void }) {
  const { data, isLoading, isError } = useTermReports(term);
  if (isLoading) return <div className="space-y-2"><div className="skeleton h-10 rounded-xl" /><div className="skeleton h-40 rounded-xl" /></div>;
  if (isError || !data) return <FormMessage tone="error">Karneler yüklenemedi.</FormMessage>;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-bold">{data.term.label} <span className="text-meta">· {data.publishedCount}/{data.rows.length} yayında{data.draftCount ? ` · ${data.draftCount} taslak` : ""}</span></p>
        <button type="button" onClick={() => onTerm(term ? null : data.previousTerm.key)} className="btn btn-quiet text-xs">{term ? "Bu döneme dön" : "Önceki dönem"}</button>
      </div>
      {data.rows.length ? (
        <ul className="divide-y divide-[var(--line)] overflow-hidden rounded-xl border border-[var(--line)]">
          {data.rows.map((row) => (
            <li key={row.enrollmentId}>
              <ReportRow row={row} title={<>{row.studentName} <span className="font-medium text-[var(--muted)]">· {row.instrumentName}</span></>} subtitle={isAdmin ? row.teacherName : undefined} onOpen={() => onOpen(row, data.term.key)} />
            </li>
          ))}
        </ul>
      ) : <p className="text-meta py-6 text-center">Bu dönemde karne yazılacak kurs kaydı yok.</p>}
    </div>
  );
}

function ReportRow({ row, title, subtitle, onOpen }: { row: TermReportRow; title: ReactNode; subtitle?: string; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} className="pressable flex min-h-11 w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-[var(--surface-muted)]">
      <span className="min-w-0 flex-1">
        <span className="block truncate text-xs font-bold">{title}</span>
        {subtitle && <span className="text-meta block truncate">{subtitle}</span>}
      </span>
      <StatusPill status={row.status} />
    </button>
  );
}

function StatusPill({ status }: { status: TermReportRow["status"] }) {
  const config = status === "Published"
    ? { label: "Yayında", className: "bg-[var(--success-soft)] text-[var(--success-strong)]" }
    : status === "Draft"
      ? { label: "Taslak", className: "bg-[var(--warning-soft)] text-[var(--warning-strong)]" }
      : { label: "Yazılmadı", className: "bg-[var(--surface-muted)] text-[var(--muted)]" };
  return <span className={`shrink-0 rounded-full px-2 py-1 text-[.72rem] font-bold ${config.className}`}>{config.label}</span>;
}

function TermReportEditor({ enrollmentId, term }: { enrollmentId: string; term: string }) {
  const { data: report, isLoading, isError } = useTermReport(enrollmentId, term);
  const save = useSaveTermReport(enrollmentId, term);
  const publish = usePublishTermReport(enrollmentId, term);
  const unpublish = useUnpublishTermReport(enrollmentId, term);
  const [message, setMessage] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const pending = save.isPending || publish.isPending || unpublish.isPending;

  if (isLoading) return <div className="space-y-2"><div className="skeleton h-16 rounded-xl" /><div className="skeleton h-28 rounded-xl" /></div>;
  if (isError || !report) return <FormMessage tone="error">Karne yüklenemedi.</FormMessage>;

  const published = report.status === "Published";

  async function run(action: () => Promise<unknown>, success: string) {
    setMessage(null);
    try {
      await action();
      setMessage({ tone: "success", text: success });
    } catch (err) {
      setMessage({ tone: "error", text: err instanceof ApiError ? (err.detail ?? err.title) : "İşlem tamamlanamadı." });
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-meta">{report.term.label} · {report.facts.teacherName}</p>
        {published && report.publishedAt && (
          <span className="rounded-full bg-[var(--success-soft)] px-2 py-1 text-[.72rem] font-bold text-[var(--success-strong)]">
            Yayında · {new Date(report.publishedAt).toLocaleDateString("tr-TR", { day: "numeric", month: "long" })}
          </span>
        )}
      </div>
      <TermReportFactsView facts={report.facts} />
      {published ? (
        <div className="space-y-3">
          <p className="whitespace-pre-line rounded-xl border border-[var(--line)] bg-white p-3 text-sm">{report.comment}</p>
          <p className="text-meta">Yayınlanmış karnenin verileri yayın anındaki haliyle sabittir. Düzeltmek için yayından kaldırıp yeniden yayınla.</p>
          {message && <FormMessage tone={message.tone}>{message.text}</FormMessage>}
          <div className="flex justify-end">
            <button type="button" onClick={() => void run(() => unpublish.mutateAsync(), "Karne yayından kaldırıldı; veli artık görmüyor.")} disabled={pending} className="btn btn-quiet">
              {unpublish.isPending ? "Kaldırılıyor…" : "Yayından kaldır"}
            </button>
          </div>
        </div>
      ) : (
        // Taslak formu kayıtlı yorumla bir kez açılır; sonraki yenilemeler yazılanı ezmez.
        <DraftForm
          initialComment={report.comment ?? ""}
          pending={pending}
          saving={save.isPending && !publish.isPending}
          publishing={publish.isPending}
          message={message}
          onSave={(comment) => void run(() => save.mutateAsync({ comment }), "Taslak kaydedildi; veli henüz görmüyor.")}
          // Önce yazılanı kaydet, sonra yayınla: yayınlanan yorum her zaman ekrandaki metindir.
          onPublish={(comment) => void run(async () => {
            await save.mutateAsync({ comment });
            await publish.mutateAsync();
          }, "Karne yayınlandı; veli portalında görünüyor.")}
        />
      )}
    </div>
  );
}

function DraftForm({ initialComment, pending, saving, publishing, message, onSave, onPublish }: {
  initialComment: string;
  pending: boolean;
  saving: boolean;
  publishing: boolean;
  message: { tone: "success" | "error"; text: string } | null;
  onSave: (comment: string) => void;
  onPublish: (comment: string) => void;
}) {
  const [comment, setComment] = useState(initialComment);

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    onSave(comment);
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      <label className="block">
        <span className="text-meta mb-1.5 block font-bold">Öğretmen yorumu <span className="font-medium">· veli bu metni görür</span></span>
        <AutoGrowTextarea value={comment} onChange={(event) => setComment(event.target.value)} rows={6} maxLength={TERM_REPORT_COMMENT_MAX_LENGTH}
          placeholder="Bu dönem neler başardı, nerede zorlandı, gelecek dönem neye odaklanacağız…" className="field text-sm" />
        <span className="text-meta mt-1 block text-right tabular-nums">{comment.length}/{TERM_REPORT_COMMENT_MAX_LENGTH}</span>
      </label>
      {message && <FormMessage tone={message.tone}>{message.text}</FormMessage>}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="submit" disabled={pending} className="btn btn-quiet">{saving ? "Kaydediliyor…" : "Taslak kaydet"}</button>
        <button type="button" onClick={() => onPublish(comment)} disabled={pending || !comment.trim()} className="btn btn-primary">{publishing ? "Yayınlanıyor…" : "Yayınla"}</button>
      </div>
    </form>
  );
}
