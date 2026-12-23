"use client";

import { useState, type FormEvent } from "react";
import { FormMessage, Panel } from "@/components/ui";
import { ApiError } from "@/lib/api";
import {
  useNotificationPreferences,
  useUpdateNotificationPreferences,
  type NotificationPreferences,
  type StaffAlertTopic,
  type TopicPreference,
} from "@/lib/messaging";
import { EditableRow } from "./setting-row";

// Bildirimlerim (docs/10-decisions.md AN, BF2): öğretmen ve yönetici hangi bildirimi WhatsApp'tan
// (ve ders değişikliğinde e-postayla) alacağını seçer. Zil her zaman açık - o kayıt.
const TOPIC_TEXT: Record<StaffAlertTopic, { title: string; detail: string }> = {
  LessonChanges: { title: "Ders değişiklikleri", detail: "Saat değişince, iptal olunca, telafi planlanınca." },
  AttendanceMissing: { title: "Yoklama girilmedi", detail: "Ders bitti, yoklama yoksa. Mesajdaki düğmeyle yoklamayı girebilirsin." },
  GuardianRsvp: { title: "Veli yanıtları", detail: "Veli gelemeyeceğini ya da gecikeceğini bildirince." },
};

// Anahtar sütunları başlıkla hizalı kalsın diye başlık ve satırlar aynı ızgarayı kullanır.
const GRID = "grid grid-cols-[minmax(0,1fr)_4rem_3.5rem] items-center gap-x-2 px-4";

export function NotificationSettings({ editingPhone, onEditingPhoneChange }: { editingPhone: boolean; onEditingPhoneChange: (open: boolean) => void }) {
  const { data, isLoading, error } = useNotificationPreferences();

  return (
    <div id="bildirimler" className="scroll-mt-20">
      <Panel title="Bildirimler" meta="Uygulamadaki zil hep açık" flush>
        {isLoading && <div className="space-y-2 p-4" aria-label="Yükleniyor">{[0, 1, 2].map((row) => <div key={row} className="skeleton h-11 rounded-lg" />)}</div>}
        {error && <div className="p-4"><FormMessage tone="error">Bildirim tercihleri yüklenemedi.</FormMessage></div>}
        {data && (
          <div className="divide-y divide-[var(--line)]">
            <PhoneRow preferences={data} open={editingPhone} onOpenChange={onEditingPhoneChange} />
            <div>
              <div aria-hidden className={`${GRID} text-meta pt-2.5 text-center font-semibold`}>
                <span /><span>WhatsApp</span><span>E-posta</span>
              </div>
              <ul>
                {data.topics.map((topic) => <TopicRow key={topic.topic} preference={topic} />)}
              </ul>
            </div>
          </div>
        )}
      </Panel>
    </div>
  );
}

function PhoneRow({ preferences, open, onOpenChange }: { preferences: NotificationPreferences; open: boolean; onOpenChange: (open: boolean) => void }) {
  const { phoneNumber, phoneEditable } = preferences;
  const [message, setMessage] = useState<string | null>(null);
  const missing = <span className="font-semibold text-[var(--warning-strong)]">Numara yok, WhatsApp mesajı gitmez.</span>;

  if (!phoneEditable) {
    return (
      <div className="min-h-14 px-4 py-2.5">
        <p className="text-sm font-bold">WhatsApp numarası</p>
        <p className="text-meta">{phoneNumber ? `${phoneNumber} · Değiştirmek` : <>{missing} Eklemek</>} için okul yönetimine haber ver.</p>
      </div>
    );
  }

  return (
    <EditableRow
      label="WhatsApp numarası"
      value={phoneNumber ?? missing}
      message={message}
      editLabel={phoneNumber ? "Değiştir" : "Numara ekle"}
      open={open}
      onOpenChange={(next) => { setMessage(null); onOpenChange(next); }}
    >
      <PhoneForm
        phoneNumber={phoneNumber}
        onDone={(saved) => { onOpenChange(false); setMessage(saved ? "Numaran kaydedildi." : "Numaran silindi."); }}
      />
    </EditableRow>
  );
}

function PhoneForm({ phoneNumber, onDone }: { phoneNumber: string | null; onDone: (saved: string | null) => void }) {
  const update = useUpdateNotificationPreferences();
  const [value, setValue] = useState(phoneNumber ?? "");
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    try {
      const saved = await update.mutateAsync({ phoneNumber: value.trim() });
      onDone(saved.phoneNumber);
    } catch (err) {
      setError(err instanceof ApiError
        ? Object.values(err.errors ?? {}).flat()[0] ?? err.detail ?? err.title
        : "Numara kaydedilemedi.");
    }
  }

  return (
    <form onSubmit={handleSubmit} className="max-w-sm space-y-3">
      <label className="form-label">Telefon
        <input
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          autoFocus
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder="0555 123 45 67"
          className="field text-sm"
        />
      </label>
      {phoneNumber && <p className="text-meta">Boş kaydedersen numaran silinir.</p>}
      {error && <FormMessage tone="error">{error}</FormMessage>}
      <button type="submit" className="btn btn-primary" disabled={update.isPending}>
        {update.isPending ? "Kaydediliyor…" : "Kaydet"}
      </button>
    </form>
  );
}

function TopicRow({ preference }: { preference: TopicPreference }) {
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
    <li className={`${GRID} py-2`}>
      <div className="min-w-0">
        <p className="text-sm font-bold">{text.title}</p>
        <p className="text-meta">{text.detail}</p>
        {failed && <p role="alert" className="text-sm font-semibold text-[var(--danger-strong)]">Kaydedilemedi, tekrar dene.</p>}
      </div>
      <Switch
        label={`${text.title}: WhatsApp`}
        on={preference.whatsApp}
        disabled={update.isPending}
        onChange={(whatsApp) => save({ whatsApp, email: preference.email })}
      />
      {preference.emailAvailable && (
        <Switch
          label={`${text.title}: E-posta`}
          on={preference.email}
          disabled={update.isPending}
          onChange={(email) => save({ whatsApp: preference.whatsApp, email })}
        />
      )}
    </li>
  );
}

function Switch({ label, on, disabled, onChange }: { label: string; on: boolean; disabled?: boolean; onChange: (value: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className="pressable grid min-h-11 w-full place-items-center rounded-lg disabled:opacity-60"
    >
      <span className={`relative h-6 w-10 rounded-full transition-colors ${on ? "bg-[var(--success)]" : "bg-[var(--line)]"}`}>
        <span className={`absolute left-0 top-[3px] h-[18px] w-[18px] rounded-full bg-white shadow transition-transform ${on ? "translate-x-[19px]" : "translate-x-[3px]"}`} />
      </span>
    </button>
  );
}
