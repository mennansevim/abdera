// Yıl özetinin kareleri (docs/10-decisions.md BL). Sayıları sunucu hesaplar (/api/recap); burası
// yalnızca cümleye ve kareye çevirir. Hem ekran hem görseli çizen rota (/recap-image) kullanır.

export interface RecapPeriod { key: string; from: string; to: string; inProgress: boolean; estimatedFrom?: string | null }

export interface SchoolRecap {
  period: RecapPeriod; students: number; sessions: number; attendances: number; minutes: number; minutesPartial: boolean;
  newStudents: number; weekdays: number[]; topTime: string | null; branches: { name: string; count: number }[];
  shows: number; performers: number;
}

export interface StudentRecap {
  period: RecapPeriod; studentId: string; firstName: string; lessons: number; minutes: number; minutesPartial: boolean;
  weekdays: number[]; topTime: string | null; longestStreak: number; excellent: number;
  pieceCount: number; pieces: string[]; shows: { title: string; pieceTitle: string | null }[]; branches: string[];
}

export const RECAP_TEMPLATES = [
  { key: "sahne", name: "Sahne", token: "tütü" },
  { key: "plak", name: "Plak", token: "nokta" },
  { key: "saha", name: "Saha", token: "top" },
  { key: "kutlama", name: "Kutlama", token: "konfeti" },
] as const;
export type RecapTemplate = (typeof RECAP_TEMPLATES)[number]["key"];

export const DEFAULT_TEMPLATE: RecapTemplate = "plak";

// bg: zemin, ink: yazı, a ve b: çizimin iki rengi.
export const RECAP_PALETTES = [
  { key: "seker", name: "Şeker", bg: "#ffb3c4", ink: "#4d0b26", a: "#e8362d", b: "#fff6f4" },
  { key: "gunes", name: "Güneş", bg: "#ffc72e", ink: "#4d0b26", a: "#e8362d", b: "#fff6f4" },
  { key: "gece", name: "Gece", bg: "#4d0b26", ink: "#fff6f4", a: "#ffc72e", b: "#ffb3c4" },
  { key: "deniz", name: "Deniz", bg: "#0b4a52", ink: "#f2fffb", a: "#ffc72e", b: "#8fe0cf" },
] as const;
export type RecapColors = { bg: string; ink: string; a: string; b: string };
export type RecapPalette = (typeof RECAP_PALETTES)[number]["key"] | "okul";
export const SCHOOL_COLOR = "#d9662a";
export const RECAP_PALETTE_CHOICES: { key: RecapPalette; name: string }[] = [...RECAP_PALETTES.map(({ key, name }) => ({ key, name })), { key: "okul", name: "Abdera" }];

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

// Okulun kendi rengi zemin olur; yazı, üstünde daha iyi okunan renktir.
export function recapColors(palette: RecapPalette, schoolColor: string | null): RecapColors {
  const found = RECAP_PALETTES.find((item) => item.key === palette);
  if (found) return found;
  if (!schoolColor || !/^#[0-9a-f]{6}$/i.test(schoolColor)) return RECAP_PALETTES[0];
  const light = luminance(schoolColor);
  return 1.05 / (light + 0.05) >= (light + 0.05) / 0.06
    ? { bg: schoolColor, ink: "#ffffff", a: "#ffc72e", b: "#ffffff" }
    : { bg: schoolColor, ink: "#1d1020", a: "#1d1020", b: "#ffffff" };
}

export type RecapArt =
  | { kind: "hero" }
  | { kind: "count"; count: number }
  | { kind: "week"; counts: number[] }
  | { kind: "streak"; count: number }
  | { kind: "list"; items: { text: string; value?: string }[] }
  | { kind: "facts"; facts: { value: string; label: string }[] };

export interface RecapSlide { key: string; label: string; kicker: string; big: string; unit?: string; line?: string; note?: string; art: RecapArt }

const DAYS = ["Pazartesi", "Salı", "Çarşamba", "Perşembe", "Cuma", "Cumartesi", "Pazar"];
const number = (value: number) => value.toLocaleString("tr-TR");
const time = (value: string) => value.replace(":", ".");
const join = (items: string[]) => items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} ve ${items[items.length - 1]}`;
const short = (text: string, max: number) => text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;

export const periodLabel = (key: string) => key.includes("-") ? `${key} dönemi` : `${key} yılı`;

// Çizime sığmayan sayıda her parça birden fazla kaydı temsil eder; kare bunu yazar.
export const tokenStep = (count: number, max = 120) => [1, 2, 5, 10, 20, 50, 100, 200, 500].find((step) => count / step <= max) ?? 1000;

// Kayıtlar dönemin ortasında başladıysa ders, süre ve gün sayıları tahmindir (BL7); kare bunu küçük yazıyla söyler.
const ESTIMATE = "Tüm yıla göre tahmini.";

function countSlide(slide: Omit<RecapSlide, "art" | "note">, count: number, what: string, template: RecapTemplate, estimated = false): RecapSlide {
  const step = tokenStep(count);
  const token = RECAP_TEMPLATES.find((item) => item.key === template)!.token;
  return { ...slide, note: `Her ${token} ${step === 1 ? "bir" : number(step)} ${what}.${estimated ? ` ${ESTIMATE}` : ""}`, art: { kind: "count", count } };
}

function weekSlide(weekdays: number[], topTime: string | null, kicker: string, forSchool: boolean): RecapSlide | null {
  const total = weekdays.reduce((sum, count) => sum + count, 0);
  if (total < 4) return null;
  const best = weekdays.indexOf(Math.max(...weekdays));
  const at = topTime ? ` En ${forSchool ? "yoğun" : "sık ders"} saati ${time(topTime)}.` : "";
  return {
    key: "gun", label: "Gün", kicker, big: DAYS[best],
    line: `${forSchool ? "Haftanın en hareketli günü." : "Haftanın ders günü."}${at}`, art: { kind: "week", counts: weekdays },
  };
}

function hoursSlide(minutes: number, partial: boolean, kicker: string, template: RecapTemplate, estimated: boolean): RecapSlide | null {
  const hours = Math.floor(minutes / 60);
  if (hours < 2) return null;
  const days = Math.floor(hours / 24);
  return countSlide({
    key: "saat", label: "Süre", kicker, big: number(hours), unit: partial && !estimated ? "saatten fazla" : "saat",
    line: days >= 2 ? `Derste geçen süre. Ara vermeden sürse ${number(days)} gün ederdi.` : "Derste geçen süre.",
  }, hours, "saat", template, estimated);
}

const present = (slides: (RecapSlide | null | false)[]) => slides.filter((slide): slide is RecapSlide => Boolean(slide));

export function studentSlides(recap: StudentRecap, template: RecapTemplate, hideName: boolean): RecapSlide[] {
  if (recap.lessons === 0) return [];
  const name = hideName ? "Öğrencimiz" : short(recap.firstName, 16);
  const period = periodLabel(recap.period.key);
  const kicker = `${name}, ${period}`;
  const lastShow = recap.shows[recap.shows.length - 1];
  const hours = Math.floor(recap.minutes / 60);
  const estimated = Boolean(recap.period.estimatedFrom);
  return present([
    { key: "kapak", label: "Kapak", kicker: period, big: name, line: `${join(recap.branches)} ile geçen bir ${recap.period.key.includes("-") ? "dönem" : "yıl"}.`, art: { kind: "hero" } },
    countSlide({ key: "ders", label: "Ders", kicker, big: number(recap.lessons), unit: "ders", line: `${join(recap.branches)}.` }, recap.lessons, "ders", template, estimated),
    hoursSlide(recap.minutes, recap.minutesPartial, kicker, template, estimated),
    weekSlide(recap.weekdays, recap.topTime, kicker, false),
    recap.longestStreak >= 4 && {
      key: "seri", label: "Seri", kicker, big: number(recap.longestStreak), unit: "ders üst üste",
      line: "Hiç ara vermeden.", art: { kind: "streak", count: recap.longestStreak },
    },
    recap.excellent >= 2 && countSlide({
      key: "ovgu", label: "Övgü", kicker, big: number(recap.excellent), unit: "kez “Çok iyi”", line: "Öğretmeninden.",
    }, recap.excellent, "“Çok iyi”", template),
    recap.pieceCount > 0 && {
      key: "parca", label: "Parçalar", kicker, big: number(recap.pieceCount), unit: "parça",
      line: "Bu dönem çalıştıkları.", art: { kind: "list", items: recap.pieces.map((text) => ({ text: short(text, 30) })) },
    },
    lastShow && {
      key: "sahne", label: "Sahne", kicker, big: "Sahnede",
      line: lastShow.pieceTitle ? `${short(lastShow.title, 40)}, “${short(lastShow.pieceTitle, 40)}”.` : `${short(lastShow.title, 60)}.`,
      art: { kind: "hero" },
    },
    {
      key: "ozet", label: "Özet", kicker: period, big: name, note: estimated ? "Ders ve saat tüm yıla göre tahmini." : undefined, art: {
        kind: "facts", facts: [
          { value: number(recap.lessons), label: "ders" },
          hours >= 2 && { value: `${number(hours)}${recap.minutesPartial && !estimated ? "+" : ""}`, label: "saat" },
          recap.longestStreak >= 4 && { value: number(recap.longestStreak), label: "ders üst üste" },
          recap.excellent >= 2 && { value: number(recap.excellent), label: "kez “Çok iyi”" },
          recap.pieceCount > 0 && { value: number(recap.pieceCount), label: "parça" },
          recap.shows.length > 0 && { value: number(recap.shows.length), label: "kez sahnede" },
        ].filter((fact) => fact !== false),
      },
    },
  ]);
}

export function schoolSlides(recap: SchoolRecap, template: RecapTemplate): RecapSlide[] {
  if (recap.attendances === 0) return [];
  const period = periodLabel(recap.period.key);
  const year = recap.period.key;
  const hours = Math.floor(recap.minutes / 60);
  const estimated = Boolean(recap.period.estimatedFrom);
  return present([
    { key: "kapak", label: "Kapak", kicker: "Birlikte geçen bir yıl", big: year, line: `${number(recap.students)} öğrenciyle.`, art: { kind: "hero" } },
    countSlide({ key: "ogrenci", label: "Öğrenci", kicker: period, big: number(recap.students), unit: "öğrenci", line: "Bizimle ders yaptı." }, recap.students, "öğrenci", template),
    recap.sessions > 0 && countSlide({
      key: "ders", label: "Ders", kicker: period, big: number(recap.sessions), unit: "ders",
      line: `Öğrencilerimiz ${number(recap.attendances)} kez derse geldi.`,
    }, recap.sessions, "ders", template, estimated),
    hoursSlide(recap.minutes, recap.minutesPartial, period, template, estimated),
    weekSlide(recap.weekdays, recap.topTime, period, true),
    recap.newStudents > 0 && countSlide({
      key: "yeni", label: "Yeni gelenler", kicker: period, big: number(recap.newStudents), unit: "yeni öğrenci", line: "Aramıza hoş geldiler.",
    }, recap.newStudents, "öğrenci", template),
    recap.branches.length >= 2 && {
      key: "brans", label: "Dersler", kicker: period, big: short(recap.branches[0].name, 16), line: "En çok öğrencisi olan ders.",
      art: { kind: "list", items: recap.branches.map((branch) => ({ text: short(branch.name, 22), value: number(branch.count) })) },
    },
    recap.performers > 0 && countSlide({
      key: "sahne", label: "Sahne", kicker: period, big: number(recap.performers), unit: "öğrenci sahnede",
      line: recap.shows === 1 ? "Yıl sonu gösterisinde." : `${number(recap.shows)} gösteride.`,
    }, recap.performers, "öğrenci", template),
    {
      key: "ozet", label: "Özet", kicker: "Birlikte geçen bir yıl", big: year, note: estimated ? "Ders ve saat tüm yıla göre tahmini." : undefined, art: {
        kind: "facts", facts: [
          { value: number(recap.students), label: "öğrenci" },
          recap.sessions > 0 && { value: number(recap.sessions), label: "ders" },
          hours >= 2 && { value: `${number(hours)}${recap.minutesPartial && !estimated ? "+" : ""}`, label: "saat" },
          recap.newStudents > 0 && { value: number(recap.newStudents), label: "yeni öğrenci" },
          recap.performers > 0 && { value: number(recap.performers), label: "öğrenci sahnede" },
          recap.sessions >= 4 && { value: DAYS[recap.weekdays.indexOf(Math.max(...recap.weekdays))], label: "en hareketli gün" },
        ].filter((fact) => fact !== false),
      },
    },
  ]);
}

export interface RecapImageOptions { scope: "school" | "student"; studentId?: string; period: string; template: RecapTemplate; palette: RecapPalette; hideName: boolean; forGuardian?: boolean }

export function recapImageUrl(options: RecapImageOptions, slide: string) {
  const query = new URLSearchParams({ period: options.period, template: options.template, palette: options.palette, slide });
  if (options.scope === "student" && options.studentId) query.set("student", options.studentId);
  if (options.scope === "student" && options.hideName) query.set("anon", "1");
  if (options.forGuardian) query.set("for", "guardian");
  return `/recap-image?${query}`;
}
