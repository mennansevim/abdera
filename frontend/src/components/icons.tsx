import Image from "next/image";
import type { ReactNode, SVGProps } from "react";

export type IconName =
  | "home"
  | "students"
  | "teachers"
  | "calendar"
  | "wallet"
  | "bell"
  | "bank"
  | "swap"
  | "logout"
  | "search"
  | "filter"
  | "menu"
  | "close"
  | "chevron"
  | "check"
  | "x"
  | "clock"
  | "note"
  | "music"
  | "arrow-left"
  | "arrow-right"
  | "chevrons-left"
  | "chevrons-right"
  | "more"
  | "settings"
  | "shield"
  | "activity"
  | "sparkles"
  | "target"
  | "download"
  | "alert-triangle"
  | "plus"
  | "pencil"
  | "phone"
  | "whatsapp"
  | "piano"
  | "guitar"
  | "violin"
  | "drums"
  | "cake"
  | "mic"
  | "play"
  | "pause"
  | "star"
  | "trash"
  | "bug"
  | "group"
  | "chart"
  | "cash-flow"
  | "key"
  | "database";

const paths: Record<IconName, React.ReactNode> = {
  home: <><path d="m3 10 9-7 9 7"/><path d="M5 9v11h14V9M9 20v-6h6v6"/></>,
  students: <><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></>,
  teachers: <><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0M18 4l3-2v6"/></>,
  calendar: <><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/></>,
  wallet: <><path d="M3 6.5A2.5 2.5 0 0 1 5.5 4H18a2 2 0 0 1 2 2v2H5.5a2.5 2.5 0 0 1 0-5H17"/><path d="M3 6v12a2 2 0 0 0 2 2h15V8H5.5M16 13h4"/></>,
  bell: <><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M10 21h4"/></>,
  bank: <><path d="m3 9 9-6 9 6M5 10h14M6 10v8M10 10v8M14 10v8M18 10v8M3 21h18"/></>,
  swap: <><path d="M7 7h11l-3-3M17 17H6l3 3M18 7l-3 3M6 17l3-3"/></>,
  logout: <><path d="M10 17l5-5-5-5M15 12H3M21 19V5a2 2 0 0 0-2-2h-6"/></>,
  search: <><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></>,
  filter: <><path d="M4 6h16M7 12h10M10 18h4"/></>,
  menu: <path d="M4 7h16M4 12h16M4 17h16"/>,
  close: <path d="m6 6 12 12M18 6 6 18"/>,
  chevron: <path d="m9 18 6-6-6-6"/>,
  check: <path d="m5 12 4 4L19 6"/>,
  x: <path d="m6 6 12 12M18 6 6 18"/>,
  clock: <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
  note: <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h6"/></>,
  music: <><path d="M9 18V5l10-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="16" cy="16" r="3"/></>,
  "arrow-left": <path d="m15 18-6-6 6-6"/>,
  "arrow-right": <path d="m9 18 6-6-6-6"/>,
  "chevrons-left": <path d="m11 17-5-5 5-5M18 17l-5-5 5-5"/>,
  "chevrons-right": <path d="m6 17 5-5-5-5M13 17l5-5-5-5"/>,
  more: <><circle cx="5" cy="12" r="1" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1" fill="currentColor" stroke="none"/></>,
  settings: <><path d="M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4Z"/><path d="m19.4 15 .1.1a2 2 0 0 1-2.8 2.8l-.1-.1a2 2 0 0 0-3.4 1.4v.2a2 2 0 0 1-4 0v-.2a2 2 0 0 0-3.4-1.4l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A2 2 0 0 0 3.6 12a2 2 0 0 0-.6-1.4l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a2 2 0 0 0 3.4-1.4v-.2a2 2 0 1 1 4 0v.2a2 2 0 0 0 3.4 1.4l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a2 2 0 0 0 0 2.8Z"/></>,
  shield: <><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/><path d="M9 12l2 2 4-4"/></>,
  activity: <><path d="M3 12h4l2.2-6 4.1 12 2.2-6H21"/></>,
  sparkles: <><path d="m12 3-1.2 4.3L7 9l3.8 1.7L12 15l1.2-4.3L17 9l-3.8-1.7L12 3Z"/><path d="m19 14-.6 2.4L16 17l2.4.6L19 20l.6-2.4L22 17l-2.4-.6L19 14ZM5 14l-.5 1.7L3 16.2l1.5.5L5 18.5l.5-1.8 1.5-.5-1.5-.5L5 14Z"/></>,
  target: <><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2"/></>,
  download: <><path d="M12 4v11M7 10.5l5 5 5-5M5 20h14"/></>,
  // Gecikmiş aidat uyarısı için (Ders Programı ders kartları) - küçük, tanıdık bir ünlem işareti.
  "alert-triangle": <><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z"/><path d="M12 9v4M12 17h.01"/></>,
  plus: <path d="M12 5v14M5 12h14"/>,
  // Ses Defteri (issue #52): kayıt, dinleme, işaretleme, silme.
  mic: <><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3M9 21h6"/></>,
  play: <path d="M7 4.5v15l12-7.5z" fill="currentColor" strokeWidth="1"/>,
  pause: <><rect x="6.5" y="5" width="3.5" height="14" rx="1" fill="currentColor" strokeWidth="1"/><rect x="14" y="5" width="3.5" height="14" rx="1" fill="currentColor" strokeWidth="1"/></>,
  star: <path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2-5.5-2.9-5.5 2.9 1-6.2L3 9.6l6.2-.9Z"/>,
  trash: <><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/></>,
  bug: <><rect x="7" y="7" width="10" height="13" rx="5"/><path d="M9.5 7V5.5a2.5 2.5 0 0 1 5 0V7M12 11v9M3 13h4M17 13h4M4 7.5l3 2M20 7.5l-3 2M4 19l3-2M20 19l-3-2"/></>,
  // Menüde her madde kendi ikonunu taşır; daraltılmış kenar çubuğunda tek ayırt edici ikondur.
  group: <><circle cx="12" cy="6" r="3"/><circle cx="5.5" cy="15" r="2.5"/><circle cx="18.5" cy="15" r="2.5"/><path d="M8.5 13a5 5 0 0 1 7 0M1.5 21a4 4 0 0 1 8 0M14.5 21a4 4 0 0 1 8 0"/></>,
  chart: <path d="M4 3v17h17M8.5 16v-4M13 16V7M17.5 16v-6"/>,
  "cash-flow": <path d="M7.5 20V5M3.5 9l4-4 4 4M16.5 4v15M12.5 15l4 4 4-4"/>,
  key: <><circle cx="8" cy="15.5" r="4.5"/><path d="M11.3 12.3 20 3.5M16 7.5l3 3M13.5 10l2 2"/></>,
  database: <><ellipse cx="12" cy="5.5" rx="8" ry="3"/><path d="M4 5.5v13c0 1.7 3.6 3 8 3s8-1.3 8-3v-13M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/></>,
  pencil: <><path d="M4 20h4l10.5-10.5a2.1 2.1 0 0 0-3-3L5 17v3Z"/><path d="m14.5 6.5 3 3"/></>,
  phone: <path d="M6.5 3h3l1.5 4-2 1.5a12 12 0 0 0 5.5 5.5L16 12l4 1.5v3a2 2 0 0 1-2.2 2A16.5 16.5 0 0 1 3.5 5.2 2 2 0 0 1 5.5 3h1Z"/>,
  // Veliye WhatsApp'tan yazma bağlantısı için - konuşma balonu içinde telefon ahizesi.
  whatsapp: <><path d="M3.5 20.5 5 16a8.5 8.5 0 1 1 3.2 3.1Z"/><path d="M9 8.5c0 3.6 2.9 6.5 6.5 6.5l1-1.6-2-1-1 .9a4.5 4.5 0 0 1-2.3-2.3l.9-1-1-2Z" fill="currentColor" strokeWidth="1"/></>,
  // Öğrenci listesindeki enstrüman rozetleri için (kullanıcı isteği: "içine girmeden
  // anlayabilelim") - okulda yalnızca dört sabit enstrüman var (Piyano/Gitar/Keman/Bateri),
  // her birine özgü basit bir piktogram.
  piano: <><rect x="3" y="8" width="18" height="11" rx="1.5"/><path d="M7.5 8v6.5M11 8v6.5M14.5 8v6.5"/></>,
  guitar: <><circle cx="8.5" cy="16" r="4.3"/><circle cx="11" cy="10.3" r="2.6"/><path d="M12.1 8 16 3.5M15 5l2-2.2"/></>,
  violin: <><circle cx="9.5" cy="15" r="3.3"/><circle cx="11.2" cy="10.6" r="2"/><path d="M11.9 8.7 14.5 4M5 19 18 5"/></>,
  drums: <><ellipse cx="12" cy="7.5" rx="7" ry="3"/><path d="M5 7.5v7.5a7 3 0 0 0 14 0V7.5"/><path d="m8.5 4 2 2.3M17 3.7l-2 2.6"/></>,
  cake: <><rect x="4" y="13" width="16" height="8" rx="1.5"/><path d="M4 17h16"/><path d="M8 13V9M12 13V9M16 13V9"/><path d="M8 6a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z" fill="currentColor" stroke="none"/><path d="M12 6a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z" fill="currentColor" stroke="none"/><path d="M16 6a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z" fill="currentColor" stroke="none"/></>,
};

export function Icon({ name, ...props }: { name: IconName } & SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      {paths[name]}
    </svg>
  );
}

// Öğrenci listesi rozetleri (student/teacher isimleri değil, ENSTRÜMAN adına göre eşleşir -
// backend `instruments.name` Türkçe döner, örn. "Piyano"). Okulda yalnızca dört sabit
// enstrüman var; tanınmayan bir isim gelirse (yeni enstrüman eklenirse) genel nota ikonuna
// düşer, hiçbir zaman kırılmaz.
export const INSTRUMENT_BADGE_STYLES: Record<string, { icon: IconName; className: string }> = {
  Piyano: { icon: "piano", className: "bg-[#efe3ff] text-[#5b3aa0]" },
  Gitar: { icon: "guitar", className: "bg-[var(--brand-soft)] text-[var(--brand-strong)]" },
  Keman: { icon: "violin", className: "bg-[#fde3ea] text-[#a8285a]" },
  Bateri: { icon: "drums", className: "bg-[var(--success-soft)] text-[var(--success-strong)]" },
  // Çello yaylı bir çalgı - Keman'ın ikonunu paylaşır ama rengiyle ayrışır.
  "Çello": { icon: "violin", className: "bg-[#e6efe4] text-[#3f6b46]" },
  // Resim tek grup dersi; müzik ikonu yanıltıcı olurdu.
  Resim: { icon: "pencil", className: "bg-[#fdefe0] text-[#9a5a18]" },
};

// Dolgulu enstrüman silüetleri - takvim ders kartlarındaki fligran için (dashboard/calendar).
// Çizgi ikonlar (yukarıdaki `paths`) dolguyla basılınca şekli kaybediyor (piyano düz bir
// dikdörtgene dönüşüyordu), bu yüzden fligrana özel, tek parça okunan silüetler.
const SILHOUETTES: Record<string, ReactNode> = {
  // Tuş sırası silüetin en altında; fligran kartın altından taşınca kesilip piyano şekilsiz bir
  // lekeye dönüşüyordu. Şekil yukarı kaydırıldı ki tuşlar görünür alanda kalsın.
  piano: <g transform="translate(0 -7)"><path d="M8 48V16a8 8 0 0 1 8-8h12c10 0 13 8 17 15c4 7 11 9 11 17v8z"/><path d="M8 51h5v7H8zM16 51h5v7h-5zM24 51h5v7h-5zM32 51h5v7h-5zM40 51h5v7h-5zM48 51h8v7h-8z"/></g>,
  guitar: <g transform="rotate(-35 32 32)"><circle cx="32" cy="47" r="12"/><circle cx="32" cy="32" r="8.5"/><rect x="29.5" y="4" width="5" height="26"/><rect x="27" y="0" width="10" height="8" rx="2"/></g>,
  violin: <><g transform="rotate(25 32 32)"><ellipse cx="32" cy="46" rx="10" ry="9"/><ellipse cx="32" cy="30" rx="8" ry="7.5"/><rect x="28" y="34" width="8" height="8"/><rect x="30" y="6" width="4" height="22"/><circle cx="32" cy="5" r="3.5"/></g><rect x="4" y="30" width="58" height="2.5" rx="1" transform="rotate(-35 32 32)"/></>,
  // Resim: palet (başparmak deliği + boya lekeleri) - müzik silüetlerinden şekliyle ayrışır.
  pencil: <path fillRule="evenodd" d="M32 6C16 6 4 17 4 31c0 13 10 23 22 23c5 0 7-3 7-6c0-4-3-5-3-8c0-3 2-5 6-5h8c10 0 16-6 16-13C60 13 47 6 32 6zM18 26a5 5 0 1 0 0.01 0zM28 15a5 5 0 1 0 0.01 0zM42 16a5 5 0 1 0 0.01 0zM20 40a5 5 0 1 0 0.01 0z"/>,
  drums: <><ellipse cx="32" cy="46" rx="22" ry="7"/><rect x="10" y="28" width="44" height="18"/><ellipse cx="32" cy="28" rx="22" ry="7"/><rect x="14" y="5" width="3" height="24" rx="1.5" transform="rotate(-30 16 18)"/><rect x="47" y="5" width="3" height="24" rx="1.5" transform="rotate(30 48 18)"/></>,
};

export function InstrumentSilhouette({ instrumentName, ...props }: { instrumentName: string } & SVGProps<SVGSVGElement>) {
  const shape = SILHOUETTES[instrumentBadgeStyle(instrumentName).icon];
  if (!shape) return null;
  return <svg viewBox="0 0 64 64" fill="currentColor" aria-hidden="true" {...props}>{shape}</svg>;
}

export function instrumentBadgeStyle(instrumentName: string) {
  return INSTRUMENT_BADGE_STYLES[instrumentName] ?? { icon: "music" as const, className: "bg-[var(--surface-muted)] text-[var(--muted)]" };
}

export function BrandMark({ compact = false }: { compact?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <Image
        src="/abdera-logo.webp"
        alt=""
        width={44}
        height={44}
        sizes="44px"
        loading="eager"
        unoptimized
        aria-hidden="true"
        className={`${compact ? "h-9 w-9" : "h-11 w-11"} shrink-0 rounded-full bg-white object-cover shadow-[0_7px_18px_rgba(70,34,30,.2)] ring-1 ring-white/35`}
      />
      {!compact && (
        <span className="leading-none">
          <span className="block font-serif text-[1.25rem] font-bold italic tracking-[-0.03em]">Abdera</span>
          <span className="mt-1 block text-[.75rem] font-medium tracking-[0.08em] opacity-60">SANAT AKADEMİ</span>
        </span>
      )}
    </span>
  );
}
