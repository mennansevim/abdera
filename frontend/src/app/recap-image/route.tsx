import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import type { CSSProperties, ReactNode } from "react";
import {
  RECAP_PALETTES, RECAP_TEMPLATES, recapColors, SCHOOL_COLOR, schoolSlides, studentSlides,
  type RecapColors, type RecapPalette, type RecapSlide, type RecapTemplate, type SchoolRecap, type StudentRecap,
} from "@/lib/recap-slides";
import { apiReader, UUID } from "./api";
import { drawArt, HEIGHT, textPlace, WEEK_X, WIDTH } from "./art";

// Yıl özeti karesi (docs/10-decisions.md BL): 1080x1920 PNG. Ekrandaki önizleme de indirilen dosya da bu
// rotadır, ikisi ayrışamaz. Veriyi isteği yapanın çereziyle API'den okur: yetkiyi API denetler, oturumsuz biri
// görsel ürettiremez. `for=guardian` velinin kendi ucunu okur (yalnızca kendi çocuğu, okulun açtığı dönem - BL4).
export const dynamic = "force-dynamic";

const PRODUCT_CREDIT = "miredo.app";
const SCHOOL = "Abdera Sanat";

const FONTS = [
  { file: "Satoshi-Medium.ttf", name: "Satoshi", weight: 500, style: "normal" },
  { file: "Satoshi-Bold.ttf", name: "Satoshi", weight: 700, style: "normal" },
  { file: "Satoshi-Black.ttf", name: "Satoshi", weight: 900, style: "normal" },
  { file: "Outfit-ExtraBold.ttf", name: "Outfit", weight: 800, style: "normal" },
  { file: "Lora-BoldItalic.ttf", name: "Lora", weight: 700, style: "italic" },
] as const;
let fonts: Promise<{ name: string; data: Buffer; weight: 500 | 700 | 800 | 900; style: "normal" | "italic" }[]> | undefined;
const loadFonts = () => fonts ??= Promise.all(FONTS.map(async ({ file, ...font }) => ({ ...font, data: await readFile(join(process.cwd(), "assets/recap-fonts", file)) })));

const DISPLAY: Record<RecapTemplate, CSSProperties> = {
  sahne: { fontFamily: "Satoshi", fontWeight: 900, letterSpacing: "-0.04em" },
  plak: { fontFamily: "Outfit", fontWeight: 800, letterSpacing: "-0.04em" },
  saha: { fontFamily: "Satoshi", fontWeight: 900, letterSpacing: "-0.04em" },
  kutlama: { fontFamily: "Lora", fontWeight: 700, fontStyle: "italic", letterSpacing: "-0.03em" },
};

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const template = RECAP_TEMPLATES.find((item) => item.key === query.get("template"))?.key;
  const palette = [...RECAP_PALETTES.map((item) => item.key), "okul" as const].find((key) => key === query.get("palette")) as RecapPalette | undefined;
  const student = query.get("student");
  if (!template || !palette || (student && !UUID.test(student))) return new Response("Geçersiz istek", { status: 400 });

  const forGuardian = query.get("for") === "guardian";
  if (forGuardian && !student) return new Response("Geçersiz istek", { status: 400 });

  const read = apiReader(request);
  const period = encodeURIComponent(query.get("period") ?? "");
  const recapResponse = await read(forGuardian ? `/api/guardian/me/students/${student}/recap` : student ? `/api/recap/students/${student}?period=${period}` : `/api/recap/school?period=${period}`);
  if (!recapResponse.ok) return new Response("Özet okunamadı", { status: recapResponse.status });
  const recap: unknown = await recapResponse.json();

  const slides = student
    ? studentSlides(recap as StudentRecap, template, query.get("anon") === "1")
    : schoolSlides(recap as SchoolRecap, template);
  const slide = slides.find((item) => item.key === query.get("slide"));
  if (!slide) return new Response("Bu dönemde böyle bir kare yok", { status: 404 });

  return new ImageResponse(
    <Slide slide={slide} template={template} colors={recapColors(palette, SCHOOL_COLOR)} school={SCHOOL} logo={await loadLogo()} />,
    { width: WIDTH, height: HEIGHT, fonts: await loadFonts(), headers: { "Cache-Control": "private, max-age=300" } },
  );
}

// Çizici WebP okumaz, bu yüzden abdera-logo.webp değil PNG simge.
let logoData: Promise<string> | undefined;
const loadLogo = () => logoData ??= readFile(join(process.cwd(), "public/icon-512.png")).then((file) => `data:image/png;base64,${file.toString("base64")}`);

const bigSize = (text: string, narrow: boolean) => {
  const size = text.length <= 2 ? 320 : text.length <= 4 ? 300 : text.length <= 6 ? 236 : text.length <= 8 ? 190 : text.length <= 10 ? 158 : 116;
  return narrow ? Math.min(size, 210) : size;
};

function Slide({ slide, template, colors, school, logo }: { slide: RecapSlide; template: RecapTemplate; colors: RecapColors; school: string; logo: string }) {
  const place = textPlace(template, slide.art);
  const centered = place === "middle";
  const compact = slide.art.kind === "list" || slide.art.kind === "facts";
  const size = bigSize(slide.big, compact);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">${drawArt(template, slide.art, colors)}</svg>`;
  // Instagram story'nin üstündeki ve altındaki düğmeler yaklaşık 250 px kaplar; yazı o alana girmez.
  const box: CSSProperties = place === "bottom" ? { top: 1150 }
    : place === "middle" ? { top: 640, height: 620, justifyContent: "center", alignItems: "center", textAlign: "center" }
      : { top: 350 };
  return (
    <div style={{ display: "flex", position: "relative", width: WIDTH, height: HEIGHT, background: colors.bg, color: colors.ink, fontFamily: "Satoshi", fontWeight: 500 }}>
      {/* eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text */}
      <img width={WIDTH} height={HEIGHT} style={{ position: "absolute", left: 0, top: 0 }} src={`data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`} />

      <div style={{ display: "flex", position: "absolute", left: 72, right: 72, top: 252, alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 18, fontSize: 40, fontWeight: 700 }}>
          {/* eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text */}
          <img src={logo} width={64} height={64} style={{ borderRadius: 14, objectFit: "contain" }} />
          {school}
        </div>
        {/* Ürünün adı yalnızca burada, küçük ve soluk (docs/10-decisions.md BL3). */}
        <div style={{ display: "flex", fontSize: 26, opacity: 0.6 }}>{PRODUCT_CREDIT}</div>
      </div>

      <div style={{ display: "flex", flexDirection: "column", position: "absolute", left: 72, right: 72, ...box }}>
        <div style={{ display: "flex", fontSize: 42, fontWeight: 700 }}>{slide.kicker}</div>
        <div style={{ display: "flex", ...DISPLAY[template], fontSize: size, lineHeight: template === "kutlama" ? 1.16 : 0.98, marginTop: 6, marginLeft: centered ? 0 : -size * 0.03 }}>{slide.big}</div>
        {slide.unit && <div style={{ display: "flex", ...DISPLAY[template], letterSpacing: "-0.02em", fontSize: 84, lineHeight: 1.1 }}>{slide.unit}</div>}
        {slide.line && <div style={{ display: "flex", fontSize: 42, lineHeight: 1.3, marginTop: 14, maxWidth: 900 }}>{slide.line}</div>}
        {slide.note && <div style={{ display: "flex", fontSize: 34, lineHeight: 1.3, marginTop: 6, opacity: 0.75 }}>{slide.note}</div>}
        {slide.art.kind === "list" && <Rows colors={colors}>{slide.art.items.map((item) => (
          <Row key={item.text} colors={colors}><span>{item.text}</span>{item.value && <span style={{ fontWeight: 900 }}>{item.value}</span>}</Row>
        ))}</Rows>}
        {slide.art.kind === "facts" && (
          <div style={{ display: "flex", flexWrap: "wrap", marginTop: 44 }}>
            {slide.art.facts.map((fact) => (
              <div key={fact.label} style={{ display: "flex", flexDirection: "column", width: "50%", marginBottom: 34 }}>
                <div style={{ display: "flex", ...DISPLAY[template], fontSize: fact.value.length > 6 ? 78 : 132, height: 140, alignItems: "flex-end", lineHeight: 1 }}>{fact.value}</div>
                <div style={{ display: "flex", fontSize: 38 }}>{fact.label}</div>
              </div>
            ))}
          </div>
        )}
      </div>

      {slide.art.kind === "week" && ["Pzt", "Sal", "Çar", "Per", "Cum", "Cmt", "Paz"].map((day, i) => (
        <div key={day} style={{ display: "flex", position: "absolute", left: WEEK_X(i) - 60, top: template === "saha" ? 1066 : 1706, width: 120, justifyContent: "center", fontSize: 32, fontWeight: 700 }}>{day}</div>
      ))}
    </div>
  );
}

function Rows({ colors, children }: { colors: RecapColors; children: ReactNode }) {
  return <div style={{ display: "flex", flexDirection: "column", marginTop: 56, borderTop: `4px solid ${colors.ink}` }}>{children}</div>;
}

function Row({ colors, children }: { colors: RecapColors; children: ReactNode }) {
  return <div style={{ display: "flex", justifyContent: "space-between", padding: "30px 0", fontSize: 60, fontWeight: 700, letterSpacing: "-0.02em", borderBottom: `2px solid ${colors.ink}` }}>{children}</div>;
}
