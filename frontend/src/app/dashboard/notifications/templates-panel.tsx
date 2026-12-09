"use client";

import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "@/components/icons";
import { Badge, EmptyState, Modal, type Tone } from "@/components/ui";
import { ApiError } from "@/lib/api";
import {
  useSendTestMessage,
  useWhatsAppTemplates,
  type TestMessageResult,
  type WhatsAppTemplate,
  type WhatsAppTemplateAudience,
  type WhatsAppTemplateCatalog,
} from "@/lib/messaging";

const AUDIENCE: Record<WhatsAppTemplateAudience, { label: string; tone: Tone }> = {
  Guardian: { label: "Veliye", tone: "brand" },
  Teacher: { label: "Öğretmene", tone: "success" },
  Staff: { label: "Öğretmen ve yöneticiye", tone: "warning" },
};

const OTHER_NUMBER = "__other__";

// Mesaj Merkezi > Şablonlar (docs/10-decisions.md AO, AQ): bütün şablonlar dolu halleriyle bir
// galeride; karta dokununca şablonlar arasında kaydırarak gezilen pencere açılır. Örnek değerler
// orada değiştirilir, seçilen numaraya deneme gönderilir. Gövde Meta'da onaylı metindir;
// panelden düzenlenmez (T1).
export function TemplatesPanel() {
  const { data, isLoading } = useWhatsAppTemplates();
  const [openName, setOpenName] = useState<string | null>(null);

  if (isLoading) return <div className="space-y-2">{Array.from({ length: 4 }, (_, index) => <div key={index} className="skeleton h-12 rounded-xl" />)}</div>;
  if (!data?.templates.length) return <section className="app-card"><EmptyState icon="whatsapp" title="Gösterilecek şablon yok." /></section>;

  const groups: { title: string; items: WhatsAppTemplate[] }[] = [
    { title: "Veliye giden", items: data.templates.filter((template) => template.audience === "Guardian") },
    { title: "Personele giden", items: data.templates.filter((template) => template.audience !== "Guardian") },
  ];

  return (
    <>
      <TemplateGallery groups={groups} onOpen={setOpenName} />
      <TemplateCarousel templateName={openName} onClose={() => setOpenName(null)} />
    </>
  );
}

function sampleValues(template: WhatsAppTemplate) {
  return Object.fromEntries(template.variables.map((variable) => [variable.name, variable.sample]));
}

// Bütün şablonlar örnek değerlerle doldurulmuş halde, alıcının göreceği gibi yan yana.
function TemplateGallery({ groups, onOpen }: { groups: { title: string; items: WhatsAppTemplate[] }[]; onOpen: (name: string) => void }) {
  return (
    <div className="space-y-5">
      <p className="text-meta">Her şablon örnek değerlerle dolu gösterilir; yeşil vurgulu kısımlar alıcıya göre değişir. Şablonlar arasında kaydırarak gezmek, değerleri değiştirmek ya da deneme göndermek için bir şablona dokun.</p>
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

// Şablon penceresi: şablonlar yatayda kayan slaytlar (kaydırma, oklar, noktalar, ← → tuşları).
// Gönderim kayıtlarındaki mesaj türüne dokununca da bu pencere o şablonda açılır. Etkin slaytın
// örnek değerleri slaytın altında değiştirilir; slayttaki önizleme değişikliği anında gösterir.
export function TemplateCarousel({ templateName, onClose }: { templateName: string | null; onClose: () => void }) {
  const { data } = useWhatsAppTemplates();
  const templates = data?.templates ?? [];
  const open = templateName !== null && templates.length > 0;

  return (
    <Modal open={open} title="Şablonlar" description="Kaydırarak ya da oklarla şablonlar arasında gez." onClose={onClose} size="lg">
      {open && data && <CarouselBody key={templateName} catalog={data} initialName={templateName} />}
    </Modal>
  );
}

function CarouselBody({ catalog, initialName }: { catalog: WhatsAppTemplateCatalog; initialName: string }) {
  const templates = catalog.templates;
  const trackRef = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(() => Math.max(0, templates.findIndex((template) => template.name === initialName)));
  const [edits, setEdits] = useState<Record<string, Record<string, string>>>({});
  const [workbenchOpen, setWorkbenchOpen] = useState(false);
  const active = templates[index];

  // Açılışta seçilen şablona animasyonsuz git; sonraki geçişler kayarak.
  useLayoutEffect(() => {
    const track = trackRef.current;
    if (track) track.scrollTo({ left: index * track.clientWidth, behavior: "instant" });
    // Yalnızca açılışta.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function go(next: number) {
    const clamped = Math.min(Math.max(next, 0), templates.length - 1);
    trackRef.current?.scrollTo({ left: clamped * trackRef.current.clientWidth, behavior: "smooth" });
    setIndex(clamped);
  }

  function onScroll() {
    const track = trackRef.current;
    // Pencere açılırken (portal yerleşirken) genişlik henüz 0 olabilir; o anki olay sayılmaz.
    if (!track || track.clientWidth === 0) return;
    const current = Math.round(track.scrollLeft / track.clientWidth);
    if (current !== index) setIndex(current);
  }

  // ← → tuşları: odak pencerenin kendisinde de olsa çalışsın diye belgeden dinlenir; yazı alanında
  // imleci oynatmak için kullanılırken slayt değişmez.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.target instanceof Element && event.target.closest("input, select, textarea")) return;
      if (event.key === "ArrowRight") { event.preventDefault(); go(index + 1); }
      if (event.key === "ArrowLeft") { event.preventDefault(); go(index - 1); }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  });

  const valuesFor = (template: WhatsAppTemplate) => edits[template.name] ?? sampleValues(template);

  return (
    <div className="space-y-3">
      <div className="relative">
        <div ref={trackRef} onScroll={onScroll} className="flex snap-x snap-mandatory overflow-x-auto"
          // globals.css'teki katmansız `* { scrollbar-width: thin }` Tailwind sınıfını ezer; satır içi stil kazanır.
          style={{ scrollbarWidth: "none" }} aria-roledescription="kaydırmalı liste" aria-label="Şablonlar">
          {templates.map((template, slide) => (
            <section
              key={template.name}
              aria-roledescription="slayt"
              aria-label={`${slide + 1} / ${templates.length}: ${template.title}`}
              aria-hidden={slide !== index}
              className="w-full shrink-0 snap-center px-1 sm:px-12"
            >
              <div className={`mx-auto max-w-md space-y-2 transition-[opacity,transform] duration-300 ${slide === index ? "scale-100 opacity-100" : "scale-95 opacity-40"}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-title">{template.title}</h3>
                  <Badge tone={AUDIENCE[template.audience].tone}>{AUDIENCE[template.audience].label}</Badge>
                </div>
                <p className="text-sm"><span className="font-semibold">Ne zaman gider: </span>{template.whenSent}</p>
                <PhonePreview template={template} values={valuesFor(template)} />
                <p className="text-meta font-mono">{template.name}</p>
              </div>
            </section>
          ))}
        </div>
        <button type="button" onClick={() => go(index - 1)} disabled={index === 0} aria-label="Önceki şablon" className="icon-btn icon-btn-quiet absolute top-1/2 left-0 hidden -translate-y-1/2 disabled:opacity-30 sm:grid">
          <Icon name="arrow-left" className="h-4 w-4" />
        </button>
        <button type="button" onClick={() => go(index + 1)} disabled={index === templates.length - 1} aria-label="Sonraki şablon" className="icon-btn icon-btn-quiet absolute top-1/2 right-0 hidden -translate-y-1/2 disabled:opacity-30 sm:grid">
          <Icon name="arrow-right" className="h-4 w-4" />
        </button>
      </div>

      <div className="flex items-center justify-center gap-1.5" role="group" aria-label="Şablon seç">
        {templates.map((template, dot) => (
          <button
            key={template.name}
            type="button"
            onClick={() => go(dot)}
            aria-label={template.title}
            aria-current={dot === index ? "true" : undefined}
            className={`h-2 rounded-full transition-all ${dot === index ? "w-6 bg-[var(--brand)]" : "w-2 bg-[var(--line)] hover:bg-[var(--muted)]"}`}
          />
        ))}
      </div>

      <div className="rounded-xl border border-[var(--line)]">
        <button type="button" onClick={() => setWorkbenchOpen((value) => !value)} aria-expanded={workbenchOpen} className="flex min-h-11 w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm font-bold">
          {active.title}: değerleri değiştir, deneme gönder
          <Icon name="chevron" className={`h-4 w-4 shrink-0 transition-transform ${workbenchOpen ? "-rotate-90" : "rotate-90"}`} />
        </button>
        {workbenchOpen && (
          <div className="space-y-4 border-t border-[var(--line)] p-3">
            <TemplateWorkbench
              key={active.name}
              template={active}
              values={valuesFor(active)}
              onChange={(values) => setEdits((current) => ({ ...current, [active.name]: values }))}
              onReset={() => setEdits((current) => { const next = { ...current }; delete next[active.name]; return next; })}
              catalog={catalog}
            />
          </div>
        )}
      </div>
    </div>
  );
}

function TemplateWorkbench({ template, values, onChange, onReset, catalog }: {
  template: WhatsAppTemplate;
  values: Record<string, string>;
  onChange: (values: Record<string, string>) => void;
  onReset: () => void;
  catalog: WhatsAppTemplateCatalog;
}) {
  const edited = template.variables.some((variable) => values[variable.name] !== variable.sample);

  return (
    <>
      {template.variables.length > 0 && (
        <fieldset className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <legend className="text-xs font-semibold text-[var(--muted)]">Örnek değerler (önizleme yukarıda değişir)</legend>
            {edited && <button type="button" onClick={onReset} className="pressable min-h-9 rounded-lg px-2 text-xs font-bold text-[var(--brand-strong)] hover:bg-[var(--brand-soft)]">Örneklere dön</button>}
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {template.variables.map((variable) => (
              <label key={variable.name} className="space-y-1 text-xs font-semibold text-[var(--muted)]">
                {variable.label}
                <input
                  className="field text-sm"
                  value={values[variable.name] ?? ""}
                  maxLength={200}
                  onChange={(event) => onChange({ ...values, [variable.name]: event.target.value })}
                />
              </label>
            ))}
          </div>
        </fieldset>
      )}

      <TestSendForm
        template={template}
        values={values}
        provider={catalog.provider}
        phoneOptions={catalog.phoneOptions}
        remainingAttempts={catalog.remainingAttempts}
        maxAttempts={catalog.maxAttempts}
        windowMinutes={catalog.windowMinutes}
      />
    </>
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
