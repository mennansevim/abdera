"use client";

import { useState, type FormEvent } from "react";
import { AddButton, AdminGate, FormActions, FormMessage, Modal, PageHeader } from "@/components/ui";
import { ApiError } from "@/lib/api";
import { useInstruments, useInstrumentMaintenanceSettings, useRunDueMaintenanceReminders, useSaveInstrumentMaintenanceSetting } from "@/lib/people";
import { SettingsBackLink } from "../settings-pages";

// Enstrüman bakımı (docs/10-decisions.md BF3), yalnızca yönetici. Ayarlar ana sayfasında durumu
// tek satırda görünür; liste ve form burada.
export default function MaintenancePage() {
  return <AdminGate><MaintenanceScreen /></AdminGate>;
}

function MaintenanceScreen() {
  const { data: settings } = useInstrumentMaintenanceSettings();
  const runDue = useRunDueMaintenanceReminders();
  const [showForm, setShowForm] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function runReminders() {
    setError(null);
    try {
      const result = await runDue.mutateAsync();
      setMessage(`${result.dueSettingCount} zamanı gelen ayar işlendi; rızası açık veliler için ${result.scheduledCount} bildirim sıraya alındı.`);
    } catch (err) {
      setMessage(null);
      setError(err instanceof ApiError ? (err.detail ?? err.title) : "Zamanı gelenler sıraya alınamadı.");
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-3">
      <PageHeader
        title="Enstrüman bakımı"
        description="Bakım zamanı gelince, izin veren velilere WhatsApp hatırlatması gider."
        actions={
          <>
            <button type="button" onClick={() => void runReminders()} disabled={runDue.isPending} className="btn btn-quiet">Zamanı gelenleri sırala</button>
            <AddButton label="Bakım ayarı ekle" onClick={() => setShowForm(true)} />
            <SettingsBackLink />
          </>
        }
      />
      {message && <FormMessage tone="success">{message}</FormMessage>}
      {error && <FormMessage tone="error">{error}</FormMessage>}

      <section className="app-card overflow-hidden">
        <div className="divide-y divide-[var(--line)]">
          {settings?.map((setting) => (
            <article key={setting.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
              <div className="min-w-0">
                <p className="text-sm font-bold">{setting.instrumentName} · {setting.maintenanceType}</p>
                <p className="text-meta mt-0.5">
                  Her {setting.periodDays} gün · {setting.notificationPreference === "WhatsApp" ? "WhatsApp" : "Bildirim yok"} · {setting.consentingGuardianCount} rızası açık veli · sonraki {new Date(setting.nextReminderAt).toLocaleDateString("tr-TR")}
                </p>
              </div>
              <span className={`shrink-0 rounded-full px-2 py-1 text-[.75rem] font-bold ${setting.isEnabled ? "bg-[var(--success-soft)] text-[var(--success-strong)]" : "bg-[var(--surface-muted)] text-[var(--muted)]"}`}>{setting.isEnabled ? "Etkin" : "Kapalı"}</span>
            </article>
          ))}
          {settings && !settings.length && <p className="text-meta px-4 py-6 text-center">Henüz bakım ayarı yok.</p>}
        </div>
      </section>

      <Modal open={showForm} title="Bakım ayarı ekle" onClose={() => setShowForm(false)} size="sm">
        <MaintenanceSettingForm onClose={() => setShowForm(false)} />
      </Modal>
    </div>
  );
}

function MaintenanceSettingForm({ onClose }: { onClose: () => void }) {
  const { data: instruments } = useInstruments();
  const save = useSaveInstrumentMaintenanceSetting();
  const [instrumentId, setInstrumentId] = useState("");
  const [maintenanceType, setMaintenanceType] = useState("");
  const [periodDays, setPeriodDays] = useState("180");
  // datetime-local yerel saat bekler; toISOString UTC verip saati 3 saat geri gösterirdi.
  const [nextReminderAt, setNextReminderAt] = useState(() => {
    const date = new Date();
    const pad = (value: number) => String(value).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  });
  const [enabled, setEnabled] = useState(true);
  const [preference, setPreference] = useState<"None" | "WhatsApp">("WhatsApp");
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    try {
      await save.mutateAsync({
        instrumentId: instrumentId || instruments?.[0]?.id || "",
        maintenanceType,
        periodDays: Number(periodDays),
        isEnabled: enabled,
        notificationPreference: preference,
        nextReminderAt: new Date(nextReminderAt).toISOString(),
      });
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.detail ?? err.title : "Bakım ayarı kaydedilemedi.");
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3.5">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="form-label">Enstrüman
          <select value={instrumentId || instruments?.[0]?.id || ""} onChange={(event) => setInstrumentId(event.target.value)} className="field text-sm">
            {instruments?.map((instrument) => <option key={instrument.id} value={instrument.id}>{instrument.name}</option>)}
          </select>
        </label>
        <label className="form-label">Bakım türü
          <input value={maintenanceType} onChange={(event) => setMaintenanceType(event.target.value)} required maxLength={200} placeholder="Örn. piyano akordu" className="field text-sm" />
        </label>
        <label className="form-label">Dönem (gün)
          <input type="number" min="1" max="3650" value={periodDays} onChange={(event) => setPeriodDays(event.target.value)} required className="field text-sm" />
        </label>
        <label className="form-label">Sonraki tarih
          <input type="datetime-local" value={nextReminderAt} onChange={(event) => setNextReminderAt(event.target.value)} required className="field text-sm" />
        </label>
        <label className="form-label">Bildirim
          <select value={preference} onChange={(event) => setPreference(event.target.value as "None" | "WhatsApp")} className="field text-sm">
            <option value="WhatsApp">WhatsApp</option>
            <option value="None">Bildirim yok</option>
          </select>
        </label>
        <label className="flex min-h-11 items-center gap-2 self-end text-xs font-semibold">
          <input type="checkbox" className="h-5 w-5 shrink-0 accent-[var(--brand)]" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} /> Etkin
        </label>
      </div>
      {error && <FormMessage tone="error">{error}</FormMessage>}
      <FormActions onCancel={onClose} submitLabel="Ayarı kaydet" pending={save.isPending} disabled={!instruments?.length} />
    </form>
  );
}
