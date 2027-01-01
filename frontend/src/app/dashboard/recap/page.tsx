"use client";

import { useState } from "react";
import { Icon } from "@/components/icons";
import { StoryPlayer } from "@/components/story-player";
import { AdminGate, EmptyState, FilterField, FormMessage, PageHeader, Panel, Segmented } from "@/components/ui";
import { errorMessage } from "@/lib/api";
import { useStudents } from "@/lib/people";
import { recapFile, recapPeriods, shareRecapFiles, useSchoolRecap, useStudentRecap } from "@/lib/recap";
import {
  DEFAULT_TEMPLATE, periodLabel, recapColors, recapImageUrl, RECAP_PALETTE_CHOICES, RECAP_TEMPLATES, SCHOOL_COLOR, schoolSlides, studentSlides,
  type RecapPalette, type RecapTemplate,
} from "@/lib/recap-slides";
import { GuardianAccess } from "./guardian-access";

// Yıl özeti (docs/10-decisions.md BL): okulun ya da bir öğrencinin yılı, paylaşılacak story kareleri olarak.
// Yalnızca yönetici: kareler okulun dışına çıkmak için hazırlanır.
export default function RecapPage() {
  return <AdminGate><Recap /></AdminGate>;
}

type Scope = "school" | "student";

function Recap() {
  const { data: students } = useStudents();
  const [periods] = useState(() => recapPeriods(new Date()));
  const [scope, setScope] = useState<Scope>("school");
  const [studentId, setStudentId] = useState("");
  const [period, setPeriod] = useState(periods[0]);
  const [template, setTemplate] = useState<RecapTemplate>(DEFAULT_TEMPLATE);
  const [palette, setPalette] = useState<RecapPalette>("seker");
  const [hideName, setHideName] = useState(false);
  const [skipped, setSkipped] = useState<string[]>([]);
  const [index, setIndex] = useState(0);
  const [busy, setBusy] = useState<"one" | "all" | null>(null);
  const [message, setMessage] = useState<{ tone: "error" | "success"; text: string } | null>(null);

  const school = useSchoolRecap(period, scope === "school");
  const student = useStudentRecap(scope === "student" ? studentId : "", period);
  const query = scope === "school" ? school : student;
  const slides = scope === "school"
    ? (school.data ? schoolSlides(school.data, template) : [])
    : (student.data ? studentSlides(student.data, template, hideName) : []);
  const chosen = slides.filter((slide) => !skipped.includes(slide.key));
  const position = Math.min(index, Math.max(0, chosen.length - 1));

  const image = (slide: string, look: { template?: RecapTemplate } = {}) =>
    recapImageUrl({ scope, studentId, period, template: look.template ?? template, palette, hideName }, slide);
  const frames = chosen.map((slide) => ({ key: slide.key, label: slide.label, src: image(slide.key) }));
  const waiting = scope === "student" && !studentId;

  function change(action: () => void) {
    action();
    setIndex(0);
    setMessage(null);
  }

  function toggle(key: string) {
    setSkipped((list) => list.includes(key) ? list.filter((item) => item !== key) : [...list, key]);
    setIndex(0);
  }

  async function share(keys: string[], kind: "one" | "all") {
    setBusy(kind);
    setMessage(null);
    try {
      const prefix = scope === "school" ? "okul" : "ogrenci";
      const files = await Promise.all(keys.map((key) => recapFile(image(key), `${prefix}-${period}-${slides.findIndex((slide) => slide.key === key) + 1}-${key}.png`)));
      const result = await shareRecapFiles(files);
      if (result === "downloaded") setMessage({ tone: "success", text: files.length === 1 ? "Kare indirildi." : `${files.length} kare indirildi.` });
    } catch {
      setMessage({ tone: "error", text: "Kareler hazırlanamadı. Bağlantını kontrol edip tekrar dene." });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-3">
      <PageHeader title="Yıl özeti" description="Okulun ya da bir öğrencinin yılını paylaşılacak karelere çevir." />

      <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <Panel>
          <div className="flex flex-wrap items-end gap-3">
            <Segmented
              label="Kimin özeti"
              value={scope}
              onChange={(value) => change(() => setScope(value))}
              options={[{ value: "school", label: "Okul", icon: "home" }, { value: "student", label: "Öğrenci", icon: "students" }]}
            />
            {scope === "student" && (
              <FilterField label="Öğrenci" className="w-full sm:w-64">
                <select value={studentId} onChange={(event) => change(() => setStudentId(event.target.value))} className="field text-sm">
                  <option value="">Öğrenci seç</option>
                  {students?.map((item) => <option key={item.id} value={item.id}>{item.firstName} {item.lastName}</option>)}
                </select>
              </FilterField>
            )}
            <FilterField label="Dönem" className="w-full sm:w-44">
              <select value={period} onChange={(event) => change(() => setPeriod(event.target.value))} className="field text-sm">
                {periods.map((key) => <option key={key} value={key}>{periodLabel(key)}</option>)}
              </select>
            </FilterField>
          </div>
          {scope === "student" && (
            <div className="mt-4 border-t border-[var(--line)] pt-4">
              <label className="flex min-h-11 items-center gap-2.5 text-sm font-semibold">
                <input type="checkbox" checked={hideName} onChange={(event) => setHideName(event.target.checked)} className="h-5 w-5 accent-[var(--brand)]" />
                Öğrencinin adını yazma
              </label>
              <p className="text-meta">Karede yalnızca ilk ad görünür. Okulun hesabında paylaşmadan önce velisinden yayın izni al.</p>
            </div>
          )}
          {query.data?.period.estimatedFrom && chosen.length > 0 && (
            <p className="text-meta mt-3">
              Yoklama kayıtları {new Date(`${query.data.period.estimatedFrom}T00:00:00`).toLocaleDateString("tr-TR", { day: "numeric", month: "long", year: "numeric" })} tarihinde başlıyor. Ders ve saat sayıları tüm yıla göre tahmin edildi, karelerde küçük yazıyla belirtilir. Diğer sayılar gerçek kayıttır.
            </p>
          )}
          {query.data?.period.inProgress && chosen.length > 0 && <p className="text-meta mt-3">Bu dönem bitmedi, sayılar bugüne kadar olan dersleri gösterir.</p>}
        </Panel>

        <div className="space-y-3 lg:sticky lg:top-4 lg:col-start-2 lg:row-span-5 lg:row-start-1">
          {frames.length > 0 && <>
            <StoryPlayer frames={frames} index={position} onIndexChange={setIndex} />
            <div className="mx-auto flex max-w-[22rem] gap-2">
              <button type="button" disabled={busy !== null} onClick={() => share(chosen.map((slide) => slide.key), "all")} className="btn btn-primary flex-1">
                <Icon name="download" className="h-4 w-4" />{busy === "all" ? "Hazırlanıyor" : <>{chosen.length} kareyi <span className="pointer-coarse:hidden">indir</span><span className="hidden pointer-coarse:inline">paylaş</span></>}
              </button>
              <button type="button" disabled={busy !== null} onClick={() => share([chosen[position].key], "one")} className="btn btn-quiet flex-1">
                {busy === "one" ? "Hazırlanıyor" : "Yalnızca bu kare"}
              </button>
            </div>
            {message && <div className="mx-auto max-w-[22rem]"><FormMessage tone={message.tone}>{message.text}</FormMessage></div>}
          </>}
        </div>

        {slides.length > 0 && <GuardianAccess period={period} />}
        {query.isError && <FormMessage tone="error">{errorMessage(query.error, "Özet yüklenemedi. Bağlantını kontrol edip sayfayı yenile.")}</FormMessage>}
        {query.isLoading && <div className="skeleton h-72 rounded-2xl" />}
        {waiting && <Panel><EmptyState icon="students" title="Bir öğrenci seç" description="Geldiği dersler, çalıştığı parçalar ve çıktığı sahne karelere dönüşür." /></Panel>}
        {query.data && slides.length === 0 && (
          <Panel><EmptyState icon="calendar" title="Bu dönemde yoklaması alınmış ders yok" description="Özet yoklamadan hazırlanır. Başka bir dönem seç ya da önce yoklamaları gir." /></Panel>
        )}

        {slides.length > 0 && (
          <Panel title="Şablon">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {RECAP_TEMPLATES.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  aria-pressed={item.key === template}
                  onClick={() => { setTemplate(item.key); setMessage(null); }}
                  className={`pressable rounded-2xl border-2 p-1.5 text-left ${item.key === template ? "border-[var(--brand)]" : "border-transparent hover:border-[var(--line)]"}`}
                >
                  <Thumb src={image(slides[0].key, { template: item.key })} />
                  <span className="mt-1.5 block px-1 text-sm font-semibold">{item.name}</span>
                </button>
              ))}
            </div>
            <div role="group" aria-label="Renk" className="mt-4 flex flex-wrap gap-2 border-t border-[var(--line)] pt-4">
              {RECAP_PALETTE_CHOICES.map((item) => {
                const colors = recapColors(item.key, SCHOOL_COLOR);
                return (
                  <button
                    key={item.key}
                    type="button"
                    aria-pressed={item.key === palette}
                    onClick={() => { setPalette(item.key); setMessage(null); }}
                    className={`pressable inline-flex min-h-11 items-center gap-2 rounded-full border-2 py-1 pl-1.5 pr-3.5 text-sm font-semibold ${item.key === palette ? "border-[var(--brand)]" : "border-[var(--line)]"}`}
                  >
                    <span aria-hidden className="grid h-7 w-7 place-items-center rounded-full" style={{ background: colors.bg }}>
                      <span className="h-3 w-3 rounded-full" style={{ background: colors.a, boxShadow: `5px 0 0 ${colors.b}` }} />
                    </span>
                    {item.name}
                  </button>
                );
              })}
            </div>
          </Panel>
        )}

        {slides.length > 0 && (
          <Panel title="Kareler" meta="Paylaşmak istemediğinin işaretini kaldır.">
            <div className="grid grid-cols-3 gap-3 sm:grid-cols-5">
              {slides.map((slide) => {
                const included = !skipped.includes(slide.key);
                return (
                  <div key={slide.key} className={included ? "" : "opacity-45"}>
                    <button
                      type="button"
                      aria-label={`${slide.label} karesini göster`}
                      disabled={!included}
                      onClick={() => setIndex(chosen.findIndex((item) => item.key === slide.key))}
                      className={`pressable block w-full rounded-xl border-2 p-1 ${included && chosen[position]?.key === slide.key ? "border-[var(--brand)]" : "border-transparent"}`}
                    >
                      <Thumb src={image(slide.key)} />
                    </button>
                    <label className="flex min-h-11 items-center gap-2 px-1 text-xs font-semibold">
                      <input type="checkbox" checked={included} disabled={included && chosen.length === 1} onChange={() => toggle(slide.key)} className="h-4 w-4 shrink-0 accent-[var(--brand)]" />
                      {slide.label}
                    </label>
                  </div>
                );
              })}
            </div>
          </Panel>
        )}
      </div>
    </div>
  );
}

function Thumb({ src }: { src: string }) {
  // eslint-disable-next-line @next/next/no-img-element -- görseli kendi rotamız üretir
  return <img src={src} alt="" loading="lazy" className="aspect-[9/16] w-full rounded-xl bg-[var(--surface-muted)] object-cover" />;
}
