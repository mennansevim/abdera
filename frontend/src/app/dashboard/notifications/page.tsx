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

// Sunucunun kabul ettiği aralık: 09:00-20:00 (NotificationAutomationSettings).
const SAME_DAY_TIMES = Array.from({ length: 23 }, (_, index) => `${String(9 + Math.floor(index / 2)).padStart(2, "0")}:${index % 2 ? "30" : "00"}`);

function AutomationSettings() {
  const { data: settings, isLoading } = useAutomationSettings();
  const update = useUpdateAutomationSettings();

  const [enabled, setEnabled] = useState(true);
  const [beforeLesson, setBeforeLesson] = useState(true);
  const [minutes, setMinutes] = useState("60");
  const [sameDay, setSameDay] = useState(false);
  const [sameDayTime, setSameDayTime] = useState("12:00");
  const [allowLate, setAllowLate] = useState(true);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadedOnce, setLoadedOnce] = useState(false);

  // Sunucudan gelen değerler yerel state'e yalnızca bir kez (ilk yüklemede) yansıtılır -
  // sonrasında admin form üzerinde düzenlerken sunucu yeniden fetch olursa üzerine yazmasın.
  if (settings && !loadedOnce) {
    setEnabled(settings.isEnabled);
    setBeforeLesson(settings.beforeLessonReminderEnabled);
    setMinutes(String(settings.lessonReminderMinutesBefore));
    setSameDay(settings.sameDayReminderEnabled);
    setSameDayTime(settings.sameDayReminderTime.slice(0, 5));
    setAllowLate(settings.allowAttendingLateResponse);
    setLoadedOnce(true);
  }

  async function save() {
    setError(null);
    setSaved(false);
    try {
      await update.mutateAsync({
        lessonReminderMinutesBefore: Number(minutes),
        isEnabled: enabled,
        allowAttendingLateResponse: allowLate,
        beforeLessonReminderEnabled: beforeLesson,
        sameDayReminderEnabled: sameDay,
        sameDayReminderTime: `${sameDayTime}:00`,
      });
      setSaved(true);
    } catch (err) {
      setError(err instanceof ApiError ? (err.detail ?? err.title) : "Otomasyon ayarı kaydedilemedi.");
    }
  }

  const noneSelected = enabled && !beforeLesson && !sameDay;
  const timeRow = "flex min-h-12 flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-xl border border-[var(--line)] bg-white px-3 py-2";
  const timeLabel = "flex min-h-11 items-center gap-2 text-sm font-semibold";
  const checkbox = "h-5 w-5 shrink-0 accent-[var(--brand)]";

  return (
    <section className="app-card space-y-4 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-title">Otomatik gönderim ayarları</h2>
          <p className="text-meta mt-1">Ders hatırlatmasının veliye gün içinde ne zaman gideceğini belirle.</p>
        </div>
        <label className="flex min-h-11 items-center gap-2 text-xs font-semibold text-[var(--muted)]">
          <input type="checkbox" className={checkbox} checked={enabled} onChange={(event) => setEnabled(event.target.checked)} disabled={isLoading} /> Otomatik gönder
        </label>
      </div>

      <fieldset className="space-y-2" disabled={isLoading || !enabled}>
        <legend className="mb-2 text-xs font-semibold text-[var(--muted)]">Hatırlatma zamanı</legend>
        <div className="grid gap-2 lg:grid-cols-2">
          <div className={timeRow}>
            <label className={timeLabel}><input type="checkbox" className={checkbox} checked={sameDay} onChange={(event) => setSameDay(event.target.checked)} /> Ders günü</label>
            <select aria-label="Ders günü saat" value={sameDayTime} onChange={(event) => setSameDayTime(event.target.value)} disabled={!sameDay} className="field w-auto text-sm">
              {SAME_DAY_TIMES.map((time) => <option key={time} value={time}>{time}</option>)}
            </select>
          </div>
          <div className={timeRow}>
            <label className={timeLabel}><input type="checkbox" className={checkbox} checked={beforeLesson} onChange={(event) => setBeforeLesson(event.target.checked)} /> Dersten önce</label>
            <select aria-label="Dersten kaç dakika önce" value={minutes} onChange={(event) => setMinutes(event.target.value)} disabled={!beforeLesson} className="field w-auto text-sm">
              {["15", "30", "45", "60"].map((value) => <option key={value} value={value}>{value} dakika önce</option>)}
            </select>
          </div>
        </div>
        {enabled && !isLoading && (
          <p className={`text-xs leading-relaxed ${noneSelected ? "font-semibold text-[var(--danger-strong)]" : "text-[var(--muted)]"}`}>
            {noneSelected
              ? "En az bir hatırlatma zamanı seç ya da otomatik gönderimi kapat."
              : sameDay && beforeLesson
                ? `Veliye ders günü (${sameDayTime}) sorulur; yanıt vermezse dersten ${minutes} dakika önce bir kez daha hatırlatılır. İki mesajın arası 2 saatten az kalacaksa yalnızca dersten önceki gider.`
                : sameDay
                  ? `Veliye ders günü (${sameDayTime}) sorulur. Bu saate yetişmeyen derslerde (örneğin sabah dersi) hatırlatma dersten 1 saat önce gider.`
                  : `Veliye dersten ${minutes} dakika önce sorulur.`}
          </p>
        )}
      </fieldset>

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-2">
          <p className="text-xs font-semibold text-[var(--muted)]">Çoktan seçmeli cevaplar</p>
          <div className="flex flex-wrap gap-2">
            <span className="inline-flex items-center gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface-muted)] px-3 py-2 text-xs text-[var(--muted)]">Geliyorum</span>
            <label className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[var(--line)] bg-white px-3 py-2 text-xs"><input type="checkbox" className={checkbox} checked={allowLate} onChange={(event) => setAllowLate(event.target.checked)} disabled={isLoading} /> Geç kalacağım</label>
            <span className="inline-flex items-center gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface-muted)] px-3 py-2 text-xs text-[var(--muted)]">Gelemiyorum</span>
          </div>
        </div>
        <button type="button" onClick={save} disabled={isLoading || update.isPending || noneSelected} className="pressable min-h-11 rounded-xl bg-[var(--brand)] px-4 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50">{update.isPending ? "Kaydediliyor…" : "Ayarları kaydet"}</button>
      </div>
      {error && <p role="alert" className="text-sm font-semibold text-[var(--danger-strong)]">{error}</p>}
      {saved && <p role="status" className="text-sm font-semibold text-[var(--success-strong)]">Otomasyon ayarı kaydedildi. {enabled ? "Bekleyen ders hatırlatmaları buna göre güncellendi." : "Bekleyen ders hatırlatmaları iptal edildi."}</p>}
    </section>
  );
}
