"use client";

import { useState } from "react";
import { EmptyState, Pager, Panel, Segmented } from "@/components/ui";
import { ApiError } from "@/lib/api";
import {
  useNotificationList,
  useNotificationSummary,
  useRetryNotification,
  type NotificationListView,
  type NotificationSummary,
} from "@/lib/messaging";
import { MessageLedger } from "./activity/ledger";
import { formatDate } from "./activity/shared";
import { TemplateCarousel } from "./templates-panel";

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

// Mesaj Merkezi > Gönderim kayıtları (docs/10-decisions.md AP, AQ): görünümler (Gönderilen ·
// Sırada · Sorunlu · İptal), sunucu özetinden bağlam notu ve Defter tablosu. Mesajın türüne
// dokununca şablon penceresi o şablonda açılır.
export function ActivityPanel() {
  const [view, setView] = useState<NotificationListView>("Recent");
  const [page, setPage] = useState(1);
  const [templateName, setTemplateName] = useState<string | null>(null);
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
    <div className="space-y-3">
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
          <div className="mt-3">
            <MessageLedger key={view} jobs={jobs} view={view} onRetry={handleRetry} retrying={retry.isPending} onOpenTemplate={setTemplateName} />
          </div>
        )}
      </Panel>
      <TemplateCarousel templateName={templateName} onClose={() => setTemplateName(null)} />
    </div>
  );
}

function reminderTiming(summary: NotificationSummary) {
  const times = [
    summary.sameDayReminderEnabled && `ders günü (hafta içi ${summary.sameDayReminderTime.slice(0, 5)}, hafta sonu ${summary.weekendReminderTime.slice(0, 5)})`,
    summary.beforeLessonReminderEnabled && `dersten ${summary.lessonReminderMinutesBefore / 60} saat önce`,
  ].filter(Boolean);
  return times.join(", yanıt gelmezse ");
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
          {summary.lessonRemindersEnabled ? <>; <b>{reminderTiming(summary)}</b> gider.</> : <>; ders hatırlatmaları şu an Otomasyon’da kapalı, yenileri eklenmiyor.</>}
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
