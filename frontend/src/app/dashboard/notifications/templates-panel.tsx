"use client";

import { Fragment, useState } from "react";
import { Badge, EmptyState, type Tone } from "@/components/ui";
import { ApiError } from "@/lib/api";
import {
  useSendTestMessage,
  useWhatsAppTemplates,
  type TestMessageResult,
  type WhatsAppTemplate,
  type WhatsAppTemplateAudience,
} from "@/lib/messaging";

const AUDIENCE: Record<WhatsAppTemplateAudience, { label: string; tone: Tone }> = {
  Guardian: { label: "Veliye", tone: "brand" },
  Teacher: { label: "Öğretmene", tone: "success" },
  Staff: { label: "Öğretmen ve yöneticiye", tone: "warning" },
};

const OTHER_NUMBER = "__other__";

// Mesaj Merkezi > Şablonlar (docs/10-decisions.md AO): şablonu seç, alıcının telefonunda nasıl
// göründüğünü gör, örnek değerleri değiştir, seçtiğin numaraya deneme gönder. Gövde Meta'da
// onaylı metindir; panelden düzenlenmez (T1).
export function TemplatesPanel() {
  const { data, isLoading } = useWhatsAppTemplates();
  const [selectedName, setSelectedName] = useState<string | null>(null);

  if (isLoading) return <div className="space-y-2">{Array.from({ length: 4 }, (_, index) => <div key={index} className="skeleton h-12 rounded-xl" />)}</div>;
  if (!data?.templates.length) return <section className="app-card"><EmptyState icon="whatsapp" title="Gösterilecek şablon yok." /></section>;

  const groups: { title: string; items: WhatsAppTemplate[] }[] = [
    { title: "Veliye giden", items: data.templates.filter((template) => template.audience === "Guardian") },
    { title: "Personele giden", items: data.templates.filter((template) => template.audience !== "Guardian") },
  ];
  const selected = selectedName ? data.templates.find((template) => template.name === selectedName) : undefined;

  // Sekme tüm şablonların dolu halleriyle açılır; bir karta dokununca değerleri değiştirip deneme
  // gönderilen tek şablon görünümüne geçilir.
  if (!selected) return <TemplateGallery groups={groups} onOpen={setSelectedName} />;

  return (
    <div className="space-y-3">
      <button type="button" onClick={() => setSelectedName(null)} className="pressable min-h-9 rounded-lg px-2 text-sm font-bold text-[var(--brand-strong)] hover:bg-[var(--brand-soft)]">
        ← Tüm şablonlar
      </button>
      <div className="grid gap-3 lg:grid-cols-[17rem_minmax(0,1fr)] lg:items-start">
        {/* Telefonda dokuz satırlık liste önizlemeyi ekranın altına itiyordu: orada seçim kutusu. */}
        <label className="block space-y-1.5 text-xs font-semibold text-[var(--muted)] lg:hidden">
          Şablon
          <select className="field text-sm" value={selected.name} onChange={(event) => setSelectedName(event.target.value)}>
            {groups.map((group) => (
              <optgroup key={group.title} label={group.title}>
                {group.items.map((template) => <option key={template.name} value={template.name}>{template.title}</option>)}
              </optgroup>
            ))}
          </select>
        </label>

        <nav aria-label="Şablonlar" className="app-card hidden overflow-hidden lg:block">
          {groups.map((group) => (
            <div key={group.title}>
              <p className="border-b border-[var(--line)] bg-[var(--surface-muted)] px-4 py-2 text-[.7rem] font-bold tracking-wide text-[var(--muted)] uppercase">{group.title}</p>
              <ul>
                {group.items.map((template) => {
                  const active = template.name === selected.name;
                  return (
                    <li key={template.name}>
                      <button
                        type="button"
                        aria-current={active ? "true" : undefined}
                        onClick={() => setSelectedName(template.name)}
                        className={`pressable flex min-h-11 w-full flex-col items-start border-b border-[var(--line)] px-4 py-2 text-left ${active ? "bg-[var(--brand-soft)]" : "hover:bg-[var(--surface-muted)]"}`}
                      >
                        <span className={`text-sm font-bold ${active ? "text-[var(--brand-strong)]" : ""}`}>{template.title}</span>
                        <span className="text-[.7rem] text-[var(--muted)]">{AUDIENCE[template.audience].label}{template.buttons.length > 0 && " · düğmeli"}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>

        {/* key: şablon değişince örnek değerler ve deneme sonucu sıfırlanır. */}
        <TemplateDetail
          key={selected.name}
          template={selected}
          provider={data.provider}
          phoneOptions={data.phoneOptions}
          remainingAttempts={data.remainingAttempts}
          maxAttempts={data.maxAttempts}
          windowMinutes={data.windowMinutes}
        />
      </div>
    </div>
  );
}

function sampleValues(template: WhatsAppTemplate) {
  return Object.fromEntries(template.variables.map((variable) => [variable.name, variable.sample]));
}

// Bütün şablonlar örnek değerlerle doldurulmuş halde, alıcının göreceği gibi yan yana.
function TemplateGallery({ groups, onOpen }: { groups: { title: string; items: WhatsAppTemplate[] }[]; onOpen: (name: string) => void }) {
  return (
    <div className="space-y-5">
      <p className="text-meta">Her şablon örnek değerlerle dolu gösterilir; yeşil vurgulu kısımlar alıcıya göre değişir. Değerleri değiştirmek ya da deneme göndermek için bir şablona dokun.</p>
      {groups.filter((group) => group.items.length > 0).map((group) => (
        <section key={group.title} className="space-y-2">
          <h2 className="text-[.7rem] font-bold tracking-wide text-[var(--muted)] uppercase">{group.title}</h2>
          <ul className="grid items-start gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {group.items.map((template) => (
              <li key={template.name} className="app-card relative flex min-w-0 flex-col gap-2 p-3 transition-colors focus-within:border-[var(--brand)] hover:border-[var(--brand)]">
                <div className="flex flex-wrap items-center gap-2">
                  {/* Başlık düğmesinin ::after'ı kartın tamamını tıklanır yapar; balon düğmenin içine girmez. */}
                  <button type="button" onClick={() => onOpen(template.name)} className="text-left text-sm font-bold outline-none after:absolute after:inset-0 after:rounded-[inherit] after:content-['']">
                    {template.title}
                  </button>
                  <Badge tone={AUDIENCE[template.audience].tone}>{AUDIENCE[template.audience].label}</Badge>
                </div>
                <p className="line-clamp-2 text-meta">{template.whenSent}</p>
                <div>
                  <PhonePreview template={template} values={sampleValues(template)} />
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function TemplateDetail({ template, provider, phoneOptions, remainingAttempts, maxAttempts, windowMinutes }: {
  template: WhatsAppTemplate;
  provider: string;
  phoneOptions: { label: string; phoneNumber: string }[];
  remainingAttempts: number;
  maxAttempts: number;
  windowMinutes: number;
}) {
  const samples = sampleValues(template);
  const [values, setValues] = useState<Record<string, string>>(samples);
  const edited = template.variables.some((variable) => values[variable.name] !== variable.sample);

  return (
    <section className="app-card min-w-0 space-y-4 p-4">
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-title">{template.title}</h2>
          <Badge tone={AUDIENCE[template.audience].tone}>{AUDIENCE[template.audience].label}</Badge>
        </div>
        <p className="text-sm"><span className="font-semibold">Ne zaman gider: </span>{template.whenSent}</p>
        <p className="text-meta font-mono">{template.name}</p>
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <div className="space-y-1.5">
          <p className="text-xs font-semibold text-[var(--muted)]">Alıcının telefonunda</p>
          <PhonePreview template={template} values={values} />
        </div>

        <div className="min-w-0 space-y-4">
          {template.variables.length > 0 && (
            <fieldset className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <legend className="text-xs font-semibold text-[var(--muted)]">Örnek değerler</legend>
                {edited && <button type="button" onClick={() => setValues(samples)} className="pressable min-h-9 rounded-lg px-2 text-xs font-bold text-[var(--brand-strong)] hover:bg-[var(--brand-soft)]">Örneklere dön</button>}
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {template.variables.map((variable) => (
                  <label key={variable.name} className="space-y-1 text-xs font-semibold text-[var(--muted)]">
                    {variable.label}
                    <input
                      className="field text-sm"
                      value={values[variable.name] ?? ""}
                      maxLength={200}
                      onChange={(event) => setValues((current) => ({ ...current, [variable.name]: event.target.value }))}
                    />
                  </label>
                ))}
              </div>
            </fieldset>
          )}

          <TestSendForm
            template={template}
            values={values}
            provider={provider}
            phoneOptions={phoneOptions}
            remainingAttempts={remainingAttempts}
            maxAttempts={maxAttempts}
            windowMinutes={windowMinutes}
          />
        </div>
      </div>
    </section>
  );
}

// WhatsApp sohbet görünümünün sade bir benzeri: başlık kalın, gövde satır sonlarıyla, değişkenler
// vurgulu, hızlı yanıt düğmeleri balonun altında ayrı satırlar.
function PhonePreview({ template, values }: { template: WhatsAppTemplate; values: Record<string, string> }) {
  if (!template.body) {
    return <p className="rounded-xl bg-[var(--danger-soft)] px-3 py-2 text-sm font-semibold text-[var(--danger-strong)]">Bu şablonun metni veritabanında yok; gönderilemez.</p>;
  }

  // split, yakalama grubundaki adları tek indislere koyar: [metin, ad, metin, ad, ...].
  const parts = template.body.split(/\{\{([A-Za-z0-9_]+)\}\}/);
  const time = new Date().toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });

  return (
    <div className="rounded-2xl bg-[#efeae2] p-3">
      <div className="max-w-[20rem] space-y-1">
        <div className="rounded-xl rounded-tl-sm bg-white px-3 pt-2 pb-1 text-[.9rem] leading-snug text-[#111b21] shadow-sm">
          {template.header && <p className="mb-1 font-bold">{template.header}</p>}
          <p className="break-words whitespace-pre-wrap">
            {parts.map((part, index) => index % 2 === 0
              ? <Fragment key={index}>{part}</Fragment>
              : <mark key={index} className="rounded bg-[#d9fdd3] px-0.5 text-inherit">{values[part]?.trim() || `{{${part}}}`}</mark>)}
          </p>
          <p className="mt-0.5 text-right text-[.68rem] text-[#667781]">{time}</p>
        </div>
        {template.buttons.map((button) => (
          <div key={button} className="rounded-xl bg-white px-3 py-2 text-center text-[.9rem] font-semibold text-[#027eb5] shadow-sm">↩ {button}</div>
        ))}
      </div>
    </div>
  );
}

function TestSendForm({ template, values, provider, phoneOptions, remainingAttempts, maxAttempts, windowMinutes }: {
  template: WhatsAppTemplate;
  values: Record<string, string>;
  provider: string;
  phoneOptions: { label: string; phoneNumber: string }[];
  remainingAttempts: number;
  maxAttempts: number;
  windowMinutes: number;
}) {
  const send = useSendTestMessage();
  const [choice, setChoice] = useState(phoneOptions[0]?.phoneNumber ?? OTHER_NUMBER);
  const [otherNumber, setOtherNumber] = useState("");
  const [result, setResult] = useState<TestMessageResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const phoneNumber = choice === OTHER_NUMBER ? otherNumber.trim() : choice;
  const isFake = provider !== "Cloud";

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setResult(null);
    try {
      setResult(await send.mutateAsync({ phoneNumber, templateName: template.name, values }));
    } catch (err) {
      if (err instanceof ApiError) {
        const fieldErrors = err.errors ? Object.values(err.errors).flat() : [];
        setError(fieldErrors.length ? fieldErrors.join(" ") : (err.detail ?? err.title));
      } else {
        setError("Deneme mesajı gönderilemedi.");
      }
    }
  }

  return (
    <form onSubmit={submit} className="space-y-2 rounded-xl border border-[var(--line)] p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-bold">Test mesajı gönder</p>
        <span className="text-meta tabular-nums">{windowMinutes} dakikada {maxAttempts} deneme · kalan {remainingAttempts}</span>
      </div>

      <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
        <div className="space-y-2">
          <label className="block space-y-1 text-xs font-semibold text-[var(--muted)]">
            Numara
            <select className="field text-sm" value={choice} onChange={(event) => setChoice(event.target.value)}>
              {phoneOptions.map((option) => <option key={`${option.phoneNumber}-${option.label}`} value={option.phoneNumber}>{option.label} · {option.phoneNumber}</option>)}
              <option value={OTHER_NUMBER}>Başka bir numara yaz…</option>
            </select>
          </label>
          {choice === OTHER_NUMBER && (
            <input
              className="field text-sm"
              inputMode="tel"
              autoComplete="off"
              placeholder="0555 123 45 67"
              aria-label="Deneme gönderilecek numara"
              value={otherNumber}
              onChange={(event) => setOtherNumber(event.target.value)}
            />
          )}
        </div>
        <button
          type="submit"
          disabled={!phoneNumber || send.isPending || remainingAttempts === 0 || !template.body}
          className="pressable min-h-11 rounded-xl bg-[var(--brand)] px-4 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50"
        >
          {send.isPending ? "Gönderiliyor…" : "Gönder"}
        </button>
      </div>

      <p className="text-meta">
        Yukarıdaki önizleme gönderilir.
        {template.buttons.length > 0 && " Deneme düğmeleri hiçbir kayda dokunmaz; basınca Gelen mesajlar'da görünür, numara personele aitse onay yanıtı da gelir."}
        {" "}Listede yalnızca personel numaraları var; deneme velinin bildirim onayına bakmadan gider.
      </p>
      {isFake && <p className="rounded-lg bg-[var(--warning-soft)] px-3 py-2 text-xs font-semibold text-[var(--warning-strong)]">Sistem deneme modunda ({provider}): mesaj gerçekten gönderilmez, yalnızca kaydı tutulur.</p>}

      {error && <p role="alert" className="rounded-lg bg-[var(--danger-soft)] px-3 py-2 text-xs font-semibold text-[var(--danger-strong)]">{error}</p>}
      {result && (result.success
        ? <p role="status" className="rounded-lg bg-[var(--success-soft)] px-3 py-2 text-xs font-semibold text-[var(--success-strong)]">{isFake ? "Deneme kaydedildi (gerçek gönderim yok)." : "Meta mesajı kabul etti; birkaç saniye içinde telefona düşer."}</p>
        : <p role="alert" className="rounded-lg bg-[var(--danger-soft)] px-3 py-2 text-xs font-semibold text-[var(--danger-strong)]">Gönderilemedi: {result.error}</p>)}
    </form>
  );
}
