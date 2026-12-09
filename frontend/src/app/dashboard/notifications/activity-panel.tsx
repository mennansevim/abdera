"use client";

import { useState } from "react";
import { Badge, EmptyState, Pager, Panel, Segmented, type Tone } from "@/components/ui";
import { ApiError } from "@/lib/api";
import {
  useNotificationList,
  useNotificationSummary,
  useRetryNotification,
  type NotificationJob,
  type NotificationJobType,
  type NotificationListView,
  type NotificationSummary,
} from "@/lib/messaging";

const TYPE_LABELS: Record<NotificationJobType, string> = {
  LessonReminder: "Ders hatırlatması",
  LessonRescheduled: "Ders saati değişti",
  MakeupApproved: "Telafi onaylandı",
  PaymentReminder: "Aidat hatırlatması",
  Birthday: "Doğum günü",
  PackageEnding: "Paket bitiyor",
  InstrumentMaintenance: "Enstrüman bakımı",
  LessonScheduleChanged: "Ders programı değişti",
  TeacherRsvpAlert: "Öğretmene veli yanıtı",
  StaffLessonChange: "Personele ders değişikliği",
  StaffAttendanceCheck: "Personele yoklama sorusu",
};

// Sunucudaki Notifications.IsOverdue ile aynı: bekleyen satır ancak vakti bundan fazla geçmiş VE
// o süredir dokunulmamışsa takılmıştır ("Yeniden dene" UpdatedAt'i yeniler, planı değil).
const OVERDUE_GRACE_MS = 15 * 60 * 1000;

// Kısa tutulur: üstte sayfanın kendi dört sekmesi var, bu seçim 375px'lik telefona sığmalı.
const VIEW_LABELS: Record<NotificationListView, string> = {
  Recent: "Gönderilen",
  Upcoming: "Sırada",
  Problems: "Sorunlu",
  Cancelled: "İptal",
};

const EMPTY_TEXT: Record<NotificationListView, string> = {
  Recent: "Henüz gönderilmiş mesaj yok.",
  Upcoming: "Sırada bekleyen mesaj yok.",
  Problems: "Sorunlu mesaj yok.",
  Cancelled: "İptal edilmiş mesaj yok.",
};

const DELIVERY_LABELS: Record<string, string> = {
  sent: "Gönderildi",
  delivered: "Teslim edildi",
  read: "Okundu",
  failed: "Teslim edilemedi",
};

function isOverdue(job: NotificationJob) {
  const cutoff = Date.now() - OVERDUE_GRACE_MS;
  return job.status === "Pending" && Date.parse(job.scheduledAt) < cutoff && (!job.updatedAt || Date.parse(job.updatedAt) < cutoff);
}

// Satırın bu görünümdeki zamanı: gönderilende gönderim anı, sıradakide planlanan an, başarısız
// ve iptalde son durum değişikliği. Gecikmiş bekleyen planlandığı anla görünür.
function eventTime(job: NotificationJob, view: NotificationListView) {
  if (view === "Upcoming" || isOverdue(job)) return job.scheduledAt;
  return job.sentAt ?? job.updatedAt ?? job.scheduledAt;
}

function status(job: NotificationJob): { label: string; tone: Tone } {
  if (job.deliveryStatus === "failed") return { label: "Teslim edilemedi", tone: "danger" };
  switch (job.status) {
    case "Sent":
      // "Gönderildi" yalnızca Meta'nın kabulü; telefona ulaştığını teslim bilgisi söyler.
      return job.deliveryStatus
        ? { label: DELIVERY_LABELS[job.deliveryStatus] ?? job.deliveryStatus, tone: "success" }
        : { label: "Gönderildi", tone: "success" };
    case "Failed":
      return { label: "Başarısız", tone: "danger" };
    case "Processing":
      return { label: "Gönderiliyor", tone: "warning" };
    case "Cancelled":
      return { label: "İptal", tone: "muted" };
    default:
      return isOverdue(job) ? { label: "Gecikti", tone: "danger" } : { label: "Sırada", tone: "brand" };
  }
}

function dayKey(iso: string) {
  const date = new Date(iso);
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

function dayLabel(iso: string) {
  const date = new Date(iso);
  const today = new Date();
  const startOf = (value: Date) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  const diff = Math.round((startOf(date) - startOf(today)) / 86_400_000);
  if (diff === 0) return "Bugün";
  if (diff === -1) return "Dün";
  if (diff === 1) return "Yarın";
  return date.toLocaleDateString("tr-TR", {
    day: "numeric",
    month: "long",
    weekday: "long",
    ...(date.getFullYear() !== today.getFullYear() && { year: "numeric" }),
  });
}

function formatTime(iso: string) {
  return new Date(iso).toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });
}

function formatDate(iso: string) {
  const date = new Date(iso);
  return date.toLocaleDateString("tr-TR", { day: "numeric", month: "long", ...(date.getFullYear() !== new Date().getFullYear() && { year: "numeric" }) });
}

// Gruplama yalnızca yüklü sayfanın içindedir; sunucu sırası (görünüme göre) aynen korunur.
function groupByDay(jobs: NotificationJob[], view: NotificationListView) {
  const days = new Map<string, { label: string; jobs: NotificationJob[] }>();
  for (const job of jobs) {
    const at = eventTime(job, view);
    const key = dayKey(at);
    const day = days.get(key) ?? { label: dayLabel(at), jobs: [] };
    day.jobs.push(job);
    days.set(key, day);
  }
  return [...days].map(([key, day]) => ({ key, ...day }));
}

// Mesaj Merkezi > Gönderim kayıtları (docs/10-decisions.md AP): varsayılan son gönderilenler,
// günlere ayrılmış tek akış. Sıradakiler ayrı sekmede, neden bu kadar çok olduklarının açıklamasıyla.
export function ActivityPanel() {
  const [view, setView] = useState<NotificationListView>("Recent");
  const [page, setPage] = useState(1);
  const { data, isLoading } = useNotificationList(view, page);
  const { data: summary } = useNotificationSummary();
  const retry = useRetryNotification();
  const [retryError, setRetryError] = useState<string | null>(null);
  const totalPages = data ? Math.max(1, Math.ceil(data.totalCount / data.pageSize)) : 1;
  const jobs = data?.items ?? [];

  function changeView(next: NotificationListView) {
    setView(next);
    setPage(1);
    setRetryError(null);
  }

  async function handleRetry(jobId: string) {
    setRetryError(null);
    try {
      await retry.mutateAsync(jobId);
    } catch (err) {
      setRetryError(err instanceof ApiError ? (err.detail ?? err.title) : "Yeniden denenemedi.");
    }
  }

  return (
    <Panel
      flush
      title="Gönderimler"
      actions={
        <Segmented
          label="Gönderim görünümü"
          // Sayı yalnızca Sorunlu'da: dikkat isteyen tek sekme o, ayrıca dört sekme telefona ancak böyle sığıyor.
          options={(Object.keys(VIEW_LABELS) as NotificationListView[]).map((value) => ({
            value,
            label: value === "Problems" && summary && summary.problemCount > 0
              ? <span className="inline-flex items-center gap-1.5">{VIEW_LABELS[value]}<span className="rounded-full bg-[var(--danger-soft)] px-1.5 text-[.68rem] text-[var(--danger-strong)] tabular-nums">{summary.problemCount}</span></span>
              : VIEW_LABELS[value],
          }))}
          value={view}
          onChange={changeView}
        />
      }
      footer={data && totalPages > 1 ? <Pager page={data.page} totalPages={totalPages} onChange={setPage} summary={`${data.totalCount} kayıt · sayfa ${data.page} / ${totalPages}`} /> : undefined}
    >
      {summary && <ViewNote view={view} summary={summary} onShowProblems={() => changeView("Problems")} />}
      {retryError && <p role="alert" className="mx-4 mt-3 rounded-xl bg-[var(--danger-soft)] px-3 py-2 text-xs font-medium text-[var(--danger-strong)]">{retryError}</p>}
      {isLoading && <div className="space-y-2 p-4">{Array.from({ length: 5 }, (_, index) => <div key={index} className="skeleton h-12 rounded-lg" />)}</div>}
      {!isLoading && jobs.length === 0 && <EmptyState icon="bell" title={EMPTY_TEXT[view]} />}

      {!isLoading && jobs.length > 0 && (
        <div>
          {groupByDay(jobs, view).map((day) => (
            <section key={day.key} aria-label={day.label}>
              <h3 className="sticky top-0 z-[1] border-y border-[var(--line)] bg-[var(--surface-muted)] px-4 py-1.5 text-xs font-bold text-[var(--muted)] first-letter:uppercase">
                {day.label} <span className="font-semibold tabular-nums">· {day.jobs.length}</span>
              </h3>
              <ul className="divide-y divide-[var(--line)]">
                {day.jobs.map((job) => (
                  <JobRow key={job.id} job={job} view={view} onRetry={handleRetry} retrying={retry.isPending} />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </Panel>
  );
}

function JobRow({ job, view, onRetry, retrying }: { job: NotificationJob; view: NotificationListView; onRetry: (jobId: string) => void; retrying: boolean }) {
  const { label, tone } = status(job);
  const recipient = job.guardianName ?? job.recipientPhoneNumber;
  const context = job.lessonType ?? (job.referenceType === "receivable" ? "Aidat" : null);
  const error = job.lastError ?? job.deliveryError;

  return (
    <li className="grid grid-cols-[3.25rem_minmax(0,1fr)_auto] items-start gap-x-3 px-4 py-2.5 text-sm hover:bg-[var(--surface-muted)]/50">
      <time dateTime={eventTime(job, view)} className="pt-0.5 font-semibold text-[var(--muted)] tabular-nums">{formatTime(eventTime(job, view))}</time>
      <div className="min-w-0 space-y-0.5">
        <p className="break-words">
          <span className="font-semibold">{TYPE_LABELS[job.type] ?? job.type}</span>
          <span className="text-[var(--muted)]"> · {recipient}</span>
        </p>
        <p className="text-meta break-words">
          {[job.studentName, context].filter(Boolean).join(" · ") || "—"}
          {view === "Cancelled" && <> · planlanmıştı: {formatDate(job.scheduledAt)} {formatTime(job.scheduledAt)}</>}
          {isOverdue(job) && " · vakti geçti, gönderilmedi"}
        </p>
        {error && (
          <details className="group text-meta text-[var(--danger-strong)]">
            <summary className="line-clamp-1 cursor-pointer break-words group-open:line-clamp-none">{error}</summary>
          </details>
        )}
      </div>
      <div className="flex flex-col items-end gap-1">
        <Badge tone={tone}>{label}</Badge>
        {job.status === "Failed" && (
          <button type="button" onClick={() => onRetry(job.id)} disabled={retrying} className="btn btn-quiet min-h-8 px-2 text-xs text-[var(--brand)] pointer-coarse:min-h-11">
            Yeniden dene
          </button>
        )}
      </div>
    </li>
  );
}

// Görünümün üstündeki tek satırlık bağlam. Sıradakiler'de "neden bu kadar bekleyen var" sorusunu
// yanıtlar: ders hatırlatmaları ders üretilirken (12 ay ileriye kadar) şimdiden sıraya konur.
function ViewNote({ view, summary, onShowProblems }: { view: NotificationListView; summary: NotificationSummary; onShowProblems: () => void }) {
  const box = "mx-4 mt-3 rounded-xl px-3 py-2 text-xs leading-relaxed";

  if (view === "Recent") {
    return (
      <div className="space-y-2">
        <p className={`${box} bg-[var(--surface-muted)] text-[var(--muted)]`}>
          Son 7 günde <b className="text-[var(--foreground)] tabular-nums">{summary.sentLast7Days}</b> mesaj gönderildi. En yenisi en üstte.
        </p>
        {summary.problemCount > 0 && (
          <button type="button" onClick={onShowProblems} className={`${box} pressable block w-[calc(100%-2rem)] bg-[var(--danger-soft)] text-left font-semibold text-[var(--danger-strong)]`}>
            {summary.problemCount} mesajda sorun var — Sorunlu sekmesinde gör →
          </button>
        )}
      </div>
    );
  }

  if (view === "Upcoming") {
    return (
      <div className={`${box} bg-[var(--brand-soft)] text-[var(--foreground)]`}>
        <p>
          Sırada <b className="tabular-nums">{summary.upcomingCount}</b> mesaj var; <b>bunlar takılmış değil.</b> Bir ders takvime eklendiğinde velisine gidecek hatırlatma da şimdiden sıraya konur
          {summary.lessonRemindersEnabled ? <> ve dersten <b>{summary.lessonReminderMinutesBefore} dakika</b> önce gider.</> : <>; ders hatırlatmaları şu an Otomasyon’da kapalı, yenileri eklenmiyor.</>}
          {" "}Dersler {summary.lessonHorizonMonths} ay ileriye kadar planlandığı için liste uzun görünür.
        </p>
        <p className="mt-1 text-[var(--muted)]">
          Önümüzdeki 7 günde <b className="text-[var(--foreground)] tabular-nums">{summary.upcomingNext7Days}</b> mesaj gidecek
          {summary.lastUpcomingAt && <>; en uzak plan {formatDate(summary.lastUpcomingAt)}</>}. Ders iptal edilir ya da saati değişirse hatırlatması da güncellenir.
        </p>
      </div>
    );
  }

  if (view === "Problems") {
    return (
      <p className={`${box} bg-[var(--surface-muted)] text-[var(--muted)]`}>
        <b className="text-[var(--foreground)]">Başarısız</b>: WhatsApp mesajı kabul etmedi ya da teslim edemedi; hatayı görmek için satıra dokun, düzelttikten sonra yeniden dene.
        {summary.overdueCount > 0 && <> <b className="text-[var(--foreground)]">Gecikti</b>: gönderim vakti geçtiği halde çıkmadı; gönderim servisi çalışmıyor olabilir.</>}
      </p>
    );
  }

  return (
    <p className={`${box} bg-[var(--surface-muted)] text-[var(--muted)]`}>
      Ders iptal edildiğinde, saati değiştiğinde ya da veli bildirimleri kapattığında bekleyen mesaj iptal olur. En son iptal edilen en üstte.
    </p>
  );
}
