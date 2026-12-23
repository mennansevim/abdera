"use client";

import { useState, type FormEvent } from "react";
import { FormMessage, PageHeader, SectionHeader } from "@/components/ui";
import { ApiError } from "@/lib/api";
import {
  useNotificationPreferences,
  useUpdateNotificationPreferences,
  type StaffAlertTopic,
  type TopicPreference,
} from "@/lib/messaging";
import { SettingsBackLink } from "../settings/settings-pages";

// Bildirimlerim (docs/10-decisions.md AN): öğretmen ve yönetici hangi bildirimi WhatsApp'tan
// (ve ders değişikliğinde e-postayla) alacağını seçer. Zil her zaman açık - o kayıt.
const TOPIC_TEXT: Record<StaffAlertTopic, { title: string; detail: string }> = {
  LessonChanges: {
    title: "Ders değişiklikleri",
    detail: "Ders saati değişince, ders iptal edilince ya da telafi dersi planlanınca.",
  },
  AttendanceMissing: {
    title: "Yoklama girilmedi",
    detail: "Biten dersin yoklaması girilmemişse. WhatsApp mesajındaki Geldi / Gelmedi düğmesine basınca yoklama Abdera'ya işlenir.",
  },
  GuardianRsvp: {
    title: "Veli yanıtları",
    detail: "Veli derse gelemeyeceğini ya da gecikeceğini bildirince.",
  },
};

export default function MyNotificationsPage() {
  const { data, isLoading, error } = useNotificationPreferences();

  return (
    <div className="mx-auto max-w-3xl space-y-3">
      <PageHeader
        title="Bildirimlerim"
        description="Hangi bildirimleri WhatsApp'tan ya da e-postayla almak istediğini seç. Uygulamadaki zil her zaman açık kalır."
        actions={<SettingsBackLink />}
      />

      {isLoading && <p className="text-meta px-1">Yükleniyor…</p>}
      {error && <FormMessage tone="error">Bildirim tercihleri yüklenemedi.</FormMessage>}

      {data && (
        <>
          <PhoneSection phoneNumber={data.phoneNumber} editable={data.phoneEditable} />
          <section className="app-card overflow-hidden">
            <div className="border-b border-[var(--line)] px-4 py-2.5">
              <SectionHeader title="Ne zaman haber verilsin?" description="Seçimin hemen kaydedilir." />
            </div>
            <ul className="divide-y divide-[var(--line)]">
              {data.topics.map((topic) => (
                <TopicRow key={topic.topic} preference={topic} hasPhone={Boolean(data.phoneNumber)} />
              ))}
            </ul>
          </section>
        </>
      )}
    </div>
  );
}

function PhoneSection({ phoneNumber, editable }: { phoneNumber: string | null; editable: boolean }) {
  const update = useUpdateNotificationPreferences();
  const [value, setValue] = useState(phoneNumber ?? "");
  const [message, setMessage] = useState<{ tone: "error" | "success"; text: string } | null>(null);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setMessage(null);
    try {
      const saved = await update.mutateAsync({ phoneNumber: value.trim() });
      setValue(saved.phoneNumber ?? "");
      setMessage({ tone: "success", text: saved.phoneNumber ? "Numaran kaydedildi." : "Numaran silindi; WhatsApp bildirimi gitmez." });
    } catch (err) {
      const text = err instanceof ApiError
        ? Object.values(err.errors ?? {}).flat()[0] ?? err.detail ?? err.title
        : "Numara kaydedilemedi.";
      setMessage({ tone: "error", text });
    }
  }

  return (
    <section className="app-card overflow-hidden">
      <div className="border-b border-[var(--line)] px-4 py-2.5">
        <SectionHeader
          title="WhatsApp numarası"
          description={editable
            ? "WhatsApp bildirimleri bu numaraya gider."
            : "Numaran öğretmen künyende kayıtlı; değiştirmek için okul yönetimine haber ver."}
        />
      </div>
      <div className="p-4">
        {editable ? (
          <form onSubmit={handleSubmit} className="flex flex-wrap items-end gap-2">
            <label className="min-w-0 flex-1">
              <span className="text-meta mb-1 block">Telefon</span>
              <input
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                value={value}
                onChange={(event) => setValue(event.target.value)}
                placeholder="0555 123 45 67"
                className="field block w-full text-sm"
              />
            </label>
            <button type="submit" className="btn btn-primary" disabled={update.isPending}>
              {update.isPending ? "Kaydediliyor…" : "Kaydet"}
            </button>
          </form>
        ) : (
          <p className="text-sm font-semibold">{phoneNumber ?? "Numara kayıtlı değil"}</p>
        )}
        {!phoneNumber && !editable && (
          <p className="text-meta mt-1">Numara girilene kadar bildirimler yalnızca uygulamada görünür.</p>
        )}
        {message && <div className="mt-3"><FormMessage tone={message.tone}>{message.text}</FormMessage></div>}
      </div>
    </section>
  );
}

function TopicRow({ preference, hasPhone }: { preference: TopicPreference; hasPhone: boolean }) {
  const update = useUpdateNotificationPreferences();
  const [failed, setFailed] = useState(false);
  const text = TOPIC_TEXT[preference.topic];

  function save(next: { whatsApp: boolean; email: boolean }) {
    setFailed(false);
    update.mutate(
      { topics: [{ topic: preference.topic, ...next }] },
      { onError: () => setFailed(true) },
    );
  }

  return (
    <li className="px-4 py-3">
      <p className="text-sm font-bold">{text.title}</p>
      <p className="text-meta">{text.detail}</p>
      <div className="mt-2 flex flex-wrap gap-x-6 gap-y-1">
        <Switch
          label="WhatsApp"
          on={preference.whatsApp}
          disabled={update.isPending}
          onChange={(whatsApp) => save({ whatsApp, email: preference.email })}
        />
        {preference.emailAvailable && (
          <Switch
            label="E-posta"
            on={preference.email}
            disabled={update.isPending}
            onChange={(email) => save({ whatsApp: preference.whatsApp, email })}
          />
        )}
      </div>
      {preference.whatsApp && !hasPhone && (
        <p className="text-meta mt-1">Numara olmadığı için WhatsApp mesajı gitmez.</p>
      )}
      {failed && <p role="alert" className="mt-1 text-sm font-semibold text-[var(--danger)]">Kaydedilemedi, tekrar dene.</p>}
    </li>
  );
}

function Switch({ label, on, disabled, onChange }: { label: string; on: boolean; disabled?: boolean; onChange: (value: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className="pressable flex min-h-11 items-center gap-2 text-left disabled:opacity-60"
    >
      <span className={`relative h-6 w-10 shrink-0 rounded-full transition-colors ${on ? "bg-[var(--success)]" : "bg-[var(--line)]"}`}>
        <span className={`absolute top-[3px] h-[18px] w-[18px] rounded-full bg-white shadow transition-transform ${on ? "translate-x-[19px]" : "translate-x-[3px]"}`} />
      </span>
      <span className="text-sm font-semibold">{label}</span>
    </button>
  );
}
