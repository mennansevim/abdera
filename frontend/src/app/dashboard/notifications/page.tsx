"use client";

import { useState } from "react";
import { AdminGate, EmptyState, PageHeader, Pager, Panel, Segmented } from "@/components/ui";
import { ApiError } from "@/lib/api";
import { ActivityPanel } from "./activity-panel";
import { TemplatesPanel } from "./templates-panel";
import {
  useAutomationSettings,
  useUpdateAutomationSettings,
  useWebhookEvents,
  type WebhookEventStatus,
} from "@/lib/messaging";

export default function NotificationsPage() {
  return <AdminGate><NotificationsPageContent /></AdminGate>;
}

// Mesaj Merkezi tamamen Admin'e özel (docs/04-permissions.md). Şablon metinleri panelden
// düzenlenmez: Meta'da onaylı şablon sabit, gövde migration'la yönetilir (docs/10-decisions.md T1);
// Şablonlar sekmesi yalnızca önizler ve deneme gönderir (AO).
function NotificationsPageContent() {
  const [activeTab, setActiveTab] = useState<"activity" | "inbound" | "templates" | "automation">("activity");

  return (
    <div className="space-y-3">
      <PageHeader
        title="Mesaj Merkezi"
        description="WhatsApp gönderimlerini, gelen mesajları, şablonların alıcıda nasıl göründüğünü ve otomatik gönderim ayarlarını takip et."
        actions={
          <Segmented
            label="Mesaj Merkezi görünümü"
            options={[{ value: "activity", label: "Gönderim kayıtları" }, { value: "inbound", label: "Gelen mesajlar" }, { value: "templates", label: "Şablonlar" }, { value: "automation", label: "Otomasyon" }]}
            value={activeTab}
            onChange={setActiveTab}
          />
        }
      />

      {activeTab === "activity" ? <ActivityPanel /> : activeTab === "inbound" ? <InboundPanel /> : activeTab === "templates" ? <TemplatesPanel /> : <AutomationSettings />}
    </div>
  );
}

const WEBHOOK_STATUS_LABELS: Record<WebhookEventStatus, string> = {
  Received: "alındı",
  Processed: "işlendi",
  Failed: "başarısız",
};

const WEBHOOK_STATUS_COLORS: Record<WebhookEventStatus, string> = {
  Received: "text-[var(--warning)]",
  Processed: "text-[var(--success-strong)]",
  Failed: "text-[var(--danger)]",
};

const DELIVERY_LABELS: Record<string, string> = {
  sent: "gönderildi",
  delivered: "teslim edildi",
  read: "okundu",
  failed: "teslim edilemedi",
};

// Veli yazdığında cevabın neden gitmediği (veli bulunamadı, onay kapalı, gönderim hatası) ve
// Meta'nın giden mesaj için bildirdiği teslim durumu burada görünür.
function InboundPanel() {
  const [filter, setFilter] = useState<WebhookEventStatus | "all">("all");
  const [page, setPage] = useState(1);
  const { data, isLoading } = useWebhookEvents(filter === "all" ? undefined : filter, page, 50);
  const events = data?.items;
  const totalPages = data ? Math.max(1, Math.ceil(data.totalCount / data.pageSize)) : 1;

  return (
    <Panel
      flush
      title="Gelen WhatsApp olayları"
      meta={data ? `${data.totalCount} kayıt` : undefined}
      actions={
        <Segmented
          label="Duruma göre filtrele"
          options={(["all", "Processed", "Failed"] as const).map((status) => ({ value: status, label: status === "all" ? "Tümü" : WEBHOOK_STATUS_LABELS[status] }))}
          value={filter}
          onChange={(status) => { setFilter(status); setPage(1); }}
        />
      }
      footer={data && totalPages > 1 ? <Pager page={data.page} totalPages={totalPages} onChange={setPage} /> : undefined}
    >
      {isLoading && <div className="space-y-2 p-4">{Array.from({ length: 5 }, (_, index) => <div key={index} className="skeleton h-10 rounded-lg" />)}</div>}
      {!isLoading && events?.length === 0 && <EmptyState icon="bell" title="Bu filtrede olay yok." />}

      {!isLoading && !!events?.length && (
        <ul className="divide-y divide-[var(--line)] md:hidden">
          {events.map((event) => {
            const isDelivery = !!event.deliveryStatus;
            const error = event.processingError ?? event.deliveryError;
            return (
              <li key={event.id} className="space-y-0.5 px-4 py-2.5 text-sm">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="min-w-0 truncate font-semibold">{event.guardianName ?? event.fromPhoneNumber ?? (isDelivery ? "Teslim bilgisi" : event.eventType)}</span>
                  <span className={`shrink-0 text-xs font-bold ${event.deliveryStatus === "failed" ? "text-[var(--danger)]" : WEBHOOK_STATUS_COLORS[event.status]}`}>
                    {event.deliveryStatus === "failed" ? "teslim edilemedi" : WEBHOOK_STATUS_LABELS[event.status]}
                  </span>
                </div>
                <p className="text-meta">{new Date(event.receivedAt).toLocaleString("tr-TR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} · {isDelivery ? "Teslim bilgisi" : event.fromPhoneNumber ? "Gelen mesaj" : event.eventType}</p>
                <p className="break-words">{event.text || (isDelivery ? DELIVERY_LABELS[event.deliveryStatus!] ?? event.deliveryStatus : "—")}</p>
                {error && <details className="group text-meta"><summary className="line-clamp-2 cursor-pointer break-words group-open:line-clamp-none">{error}</summary></details>}
              </li>
            );
          })}
        </ul>
      )}
      {!isLoading && !!events?.length && (
        <div className="hidden overflow-x-auto md:block">
          <table className="w-full min-w-[56rem] text-sm">
            <thead>
              <tr className="text-micro border-b border-[var(--line)] text-left text-[var(--muted)]">
                <th className="px-4 py-2">Zaman</th>
                <th className="px-3 py-2">Olay</th>
                <th className="px-3 py-2">Gönderen</th>
                <th className="px-3 py-2">Mesaj</th>
                <th className="px-3 py-2">Durum</th>
                <th className="px-3 py-2">Hata</th>
              </tr>
            </thead>
            <tbody>
              {events.map((event) => {
                const isDelivery = !!event.deliveryStatus;
                const error = event.processingError ?? event.deliveryError;
                return (
                  <tr key={event.id} className="border-b border-[var(--line)] last:border-0 hover:bg-[var(--surface-muted)]/50">
                    <td className="text-meta px-4 py-2 whitespace-nowrap">{new Date(event.receivedAt).toLocaleString("tr-TR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" })}</td>
                    <td className="px-3 py-2 whitespace-nowrap">{isDelivery ? "Teslim bilgisi" : event.fromPhoneNumber ? "Gelen mesaj" : event.eventType}</td>
                    <td className="px-3 py-2">{event.guardianName ?? event.fromPhoneNumber ?? "—"}</td>
                    <td className="max-w-xs px-3 py-2 break-words">{event.text || (isDelivery ? DELIVERY_LABELS[event.deliveryStatus!] ?? event.deliveryStatus : "—")}</td>
                    <td className={`px-3 py-2 font-bold whitespace-nowrap ${event.deliveryStatus === "failed" ? "text-[var(--danger)]" : WEBHOOK_STATUS_COLORS[event.status]}`}>
                      {event.deliveryStatus === "failed" ? "teslim edilemedi" : WEBHOOK_STATUS_LABELS[event.status]}
                    </td>
                    <td className="text-meta max-w-xs px-3 py-2">
                      {error
                        ? <details className="group"><summary className="line-clamp-1 cursor-pointer break-words group-open:line-clamp-none">{error}</summary></details>
                        : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

// Sunucunun kabul ettiği seçenekler (NotificationAutomationSettings, docs/10-decisions.md BA8).
const WEEKDAY_TIMES = ["09:00", "10:00", "11:00", "12:00"];
const WEEKEND_TIMES = ["08:00", "09:00"];
const HOURS_BEFORE = [1, 2, 3, 4];

function AutomationSettings() {
  const { data: settings, isLoading } = useAutomationSettings();
  const update = useUpdateAutomationSettings();

  const [beforeLesson, setBeforeLesson] = useState(true);
  const [hours, setHours] = useState("1");
  const [sameDay, setSameDay] = useState(false);
  const [weekdayTime, setWeekdayTime] = useState("12:00");
  const [weekendTime, setWeekendTime] = useState("09:00");
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadedOnce, setLoadedOnce] = useState(false);

  // Sunucudan gelen değerler yerel state'e yalnızca bir kez (ilk yüklemede) yansıtılır -
  // sonrasında admin form üzerinde düzenlerken sunucu yeniden fetch olursa üzerine yazmasın.
  if (settings && !loadedOnce) {
    setBeforeLesson(settings.isEnabled && settings.beforeLessonReminderEnabled);
    setHours(String(settings.lessonReminderMinutesBefore / 60));
    setSameDay(settings.isEnabled && settings.sameDayReminderEnabled);
    setWeekdayTime(settings.sameDayReminderTime.slice(0, 5));
    setWeekendTime(settings.weekendReminderTime.slice(0, 5));
    setLoadedOnce(true);
  }

  const anySelected = beforeLesson || sameDay;

  async function save() {
    setError(null);
    setSaved(false);
    try {
      await update.mutateAsync({
        lessonReminderMinutesBefore: Number(hours) * 60,
        // Ayrı bir aç/kapa yok: iki kutu da boşsa hatırlatma gitmez (docs/10-decisions.md BA7).
        isEnabled: anySelected,
        allowAttendingLateResponse: true,
        beforeLessonReminderEnabled: beforeLesson,
        sameDayReminderEnabled: sameDay,
        sameDayReminderTime: `${weekdayTime}:00`,
        weekendReminderTime: `${weekendTime}:00`,
      });
      setSaved(true);
    } catch (err) {
      setError(err instanceof ApiError ? (err.detail ?? err.title) : "Otomasyon ayarı kaydedilemedi.");
    }
  }

  const timeRow = "flex min-h-12 flex-wrap items-start justify-between gap-x-3 gap-y-2 rounded-xl border border-[var(--line)] bg-white px-3 py-2";
  const timeLabel = "flex min-h-11 items-center gap-2 text-sm font-semibold";
  const timeChoice = "flex items-center justify-between gap-2 text-xs font-semibold text-[var(--muted)]";
  const checkbox = "h-5 w-5 shrink-0 accent-[var(--brand)]";

  return (
    <section className="app-card space-y-4 p-4">
      <div>
        <h2 className="text-title">Otomatik gönderim ayarları</h2>
        <p className="text-meta mt-1">Ders hatırlatmasının veliye gün içinde ne zaman gideceğini belirle.</p>
      </div>

      <fieldset className="space-y-2" disabled={isLoading}>
        <legend className="mb-2 text-xs font-semibold text-[var(--muted)]">Hatırlatma zamanı</legend>
        <div className="grid gap-2 lg:grid-cols-2">
          <div className={timeRow}>
            <label className={timeLabel}><input type="checkbox" className={checkbox} checked={sameDay} onChange={(event) => setSameDay(event.target.checked)} /> Ders günü</label>
            <div className="grid w-full gap-2 sm:flex sm:w-auto sm:gap-4">
              <label className={timeChoice}>Hafta içi
                <select value={weekdayTime} onChange={(event) => setWeekdayTime(event.target.value)} disabled={!sameDay} className="field w-auto text-sm">
                  {WEEKDAY_TIMES.map((time) => <option key={time} value={time}>{time}</option>)}
                </select>
              </label>
              <label className={timeChoice}>Hafta sonu
                <select value={weekendTime} onChange={(event) => setWeekendTime(event.target.value)} disabled={!sameDay} className="field w-auto text-sm">
                  {WEEKEND_TIMES.map((time) => <option key={time} value={time}>{time}</option>)}
                </select>
              </label>
            </div>
          </div>
          <div className={timeRow}>
            <label className={timeLabel}><input type="checkbox" className={checkbox} checked={beforeLesson} onChange={(event) => setBeforeLesson(event.target.checked)} /> Dersten önce</label>
            <select aria-label="Dersten kaç saat önce" value={hours} onChange={(event) => setHours(event.target.value)} disabled={!beforeLesson} className="field w-auto text-sm">
              {HOURS_BEFORE.map((value) => <option key={value} value={value}>{value} saat önce</option>)}
            </select>
          </div>
        </div>
        {!isLoading && (
          <p className="text-xs leading-relaxed text-[var(--muted)]">
            {!anySelected
              ? "Hiçbiri seçili değil: veliye ders hatırlatması gitmez."
              : sameDay && beforeLesson
                ? `Veliye ders günü sorulur: hafta içi ${weekdayTime}, hafta sonu ${weekendTime}. Yanıt vermezse dersten ${hours} saat önce bir kez daha hatırlatılır. İki mesajın arası 1 saatten az kalacaksa yalnızca dersten önceki gider.`
                : sameDay
                  ? `Veliye ders günü sorulur: hafta içi ${weekdayTime}, hafta sonu ${weekendTime}. Bu saate yetişmeyen derslerde hatırlatma dersten 1 saat önce gider.`
                  : `Veliye dersten ${hours} saat önce sorulur.`}
            {beforeLesson && Number(hours) > 2 && " Sabah derslerinde mesaj 08:00'den önce gitmez."}
          </p>
        )}
      </fieldset>

      <div className="flex justify-end">
        <button type="button" onClick={save} disabled={isLoading || update.isPending} className="pressable min-h-11 rounded-xl bg-[var(--brand)] px-4 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50">{update.isPending ? "Kaydediliyor…" : "Ayarları kaydet"}</button>
      </div>
      {error && <p role="alert" className="text-sm font-semibold text-[var(--danger-strong)]">{error}</p>}
      {saved && <p role="status" className="text-sm font-semibold text-[var(--success-strong)]">Otomasyon ayarı kaydedildi. {anySelected ? "Bekleyen ders hatırlatmaları buna göre güncellendi." : "Bekleyen ders hatırlatmaları iptal edildi."}</p>}
    </section>
  );
}
