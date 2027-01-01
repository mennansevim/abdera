import { tokenStep, type RecapArt, type RecapColors, type RecapTemplate } from "@/lib/recap-slides";

// Yıl özeti çizimleri. Fotoğraf ve yapay zekâ yok: her şablonun bir "parçası" vardır (tütü, plak
// noktası, top, konfeti) ve parça sayısı karedeki sayının kendisidir.

export const WIDTH = 1080;
export const HEIGHT = 1920;

type Point = [x: number, y: number];
const f = (value: number) => value.toFixed(1);

function mix(from: string, to: string, share: number) {
  const channel = (hex: string, i: number) => parseInt(hex.slice(i, i + 2), 16);
  return `#${[1, 3, 5].map((i) => Math.round(channel(from, i) * (1 - share) + channel(to, i) * share).toString(16).padStart(2, "0")).join("")}`;
}

// --- Parçalar ---
const SKIN = ["#f2c19c", "#dba077", "#b97a52", "#f7d3b5"];
const HAIR = ["#2c1512", "#5a2d1a", "#3a1d14", "#8a4b22"];

function ruffle(r: number, phase: number) {
  const lobes = 18, steps = lobes * (r < 60 ? 6 : 12);
  return `M${Array.from({ length: steps }, (_, i) => {
    const a = (i / steps) * Math.PI * 2;
    const k = r * (0.91 + 0.09 * Math.abs(Math.sin((a * lobes) / 2 + phase)) ** 0.7);
    return `${f(Math.cos(a) * k)},${f(Math.sin(a) * k)}`;
  }).join("L")}Z`;
}

// shade: açık renkli eteğin gölgesi paletin canlı renginden gelir; koyuyla karışınca grileşiyordu.
function dancer([x, y]: Point, r: number, i: number, color: string, shade: string) {
  const under = mix(color, shade, 0.17), line = mix(color, shade, 0.42), scale = r / 100;
  const turn = r > 200 ? -12 : ((i * 47) % 60) - 30;
  const pleats = r < 24 ? "" : `<path d="${Array.from({ length: 36 }, (_, k) => {
    const a = (k / 36) * Math.PI * 2;
    return `M${f(Math.cos(a) * r * 0.36)},${f(Math.sin(a) * r * 0.36)}L${f(Math.cos(a) * r * 0.8)},${f(Math.sin(a) * r * 0.8)}`;
  }).join("")}" stroke="${line}" stroke-width="${f(1.5 * scale)}" fill="none" opacity=".5"/>`;
  const arm = i % 2 === 0 ? "M-27,2C-50,-22 -40,-62 -7,-68M27,2C50,-22 40,-62 7,-68" : "M-26,2C-52,2 -74,-10 -88,-30M26,2C52,2 74,-10 88,-30";
  return `<g transform="translate(${f(x)} ${f(y)}) rotate(${turn})"><path d="${ruffle(r, 0)}" fill="${under}"/><path d="${ruffle(r * 0.87, 0.8)}" fill="${color}"/>${pleats}
    <g transform="scale(${scale.toFixed(3)})"><path d="${arm}" stroke="${SKIN[i % 4]}" stroke-width="10" stroke-linecap="round" fill="none"/>
    <ellipse rx="31" ry="17" cy="3" fill="${under}"/><circle r="19" cy="-3" fill="${HAIR[i % 4]}"/><circle r="10.5" cy="13" fill="${HAIR[i % 4]}" stroke="${line}" stroke-width="3.2"/></g></g>`;
}

function ball([x, y]: Point, r: number, i: number, color: string, dark: string) {
  const line = mix(color, dark, 0.55), w = f(Math.max(1.5, r * 0.07));
  return `<g transform="translate(${f(x)} ${f(y)}) rotate(${(i * 53) % 180})"><circle r="${f(r)}" fill="${color}"/>
    <path d="M${f(-r)},0H${f(r)}M0,${f(-r)}V${f(r)}M${f(-r * 0.7)},${f(-r * 0.71)}Q${f(-r * 0.12)},0 ${f(-r * 0.7)},${f(r * 0.71)}M${f(r * 0.7)},${f(-r * 0.71)}Q${f(r * 0.12)},0 ${f(r * 0.7)},${f(r * 0.71)}" stroke="${line}" stroke-width="${w}" fill="none"/></g>`;
}

function confetti([x, y]: Point, r: number, i: number, color: string) {
  const shape = [
    `<path d="M${f(-r)},${f(r * 0.7)}L0,${f(-r * 0.9)}L${f(r)},${f(r * 0.7)}Z" fill="${color}"/>`,
    `<path d="M${f(-r)},0A${f(r)},${f(r)} 0 0 1 ${f(r)},0Z" fill="${color}"/>`,
    `<rect x="${f(-r * 0.4)}" y="${f(-r)}" width="${f(r * 0.8)}" height="${f(r * 2)}" rx="${f(r * 0.12)}" fill="${color}"/>`,
    `<circle r="${f(r * 0.66)}" fill="none" stroke="${color}" stroke-width="${f(r * 0.4)}"/>`,
    `<path d="M${Array.from({ length: 10 }, (_, k) => {
      const a = (k / 10) * Math.PI * 2 - Math.PI / 2, d = k % 2 ? r * 0.48 : r * 1.08;
      return `${f(Math.cos(a) * d)},${f(Math.sin(a) * d)}`;
    }).join("L")}Z" fill="${color}"/>`,
  ][i % 5];
  return `<g transform="translate(${f(x)} ${f(y)}) rotate(${(i * 67) % 360})">${shape}</g>`;
}

function token(template: RecapTemplate, point: Point, r: number, i: number, colors: RecapColors, accent?: boolean) {
  const color = (accent ?? i % 2 === 0) ? colors.a : colors.b;
  if (template === "sahne") return dancer(point, r, i, color, color === colors.b ? colors.a : "#4d0b26");
  if (template === "saha") return ball(point, r, i, color, "#3a1020");
  if (template === "kutlama") return confetti(point, r, i, accent === undefined && i % 3 === 2 ? colors.ink : color);
  return `<circle cx="${f(point[0])}" cy="${f(point[1])}" r="${f(r * 0.86)}" fill="${color}"/>`;
}

// --- Dizilişler ---
// Ayçiçeği dizilişi: her sayıda dengeli durur, sahnede halka olmuş bir grup gibi okunur.
function sunflower(count: number, cx: number, cy: number, R: number): { points: Point[]; r: number } {
  if (count === 1) return { points: [[cx, cy]], r: R * 0.9 };
  const c = R / Math.sqrt(count + 0.6);
  const points = Array.from({ length: count }, (_, i): Point => {
    const a = i * Math.PI * (3 - Math.sqrt(5)), d = c * Math.sqrt(i + 0.5);
    return [Math.cos(a) * d, Math.sin(a) * d];
  });
  let nearest = Infinity;
  for (let i = 0; i < count; i++) for (let j = i + 1; j < count; j++) nearest = Math.min(nearest, Math.hypot(points[i][0] - points[j][0], points[i][1] - points[j][1]));
  // Parçalar dahil bütün diziliş R yarıçaplı dairenin içinde kalır, yazıya taşmaz.
  const r = nearest * 0.52, fit = R / (Math.max(...points.map(([x, y]) => Math.hypot(x, y))) + r);
  return { points: points.map(([x, y]): Point => [cx + x * fit, cy + y * fit]), r: r * fit };
}

// Bir eğri üzerinde eşit aralıklı noktalar.
function along(curve: (t: number) => Point, count: number): { points: Point[]; gap: number } {
  const steps = 3000, walk = [0];
  for (let i = 1; i <= steps; i++) {
    const [p, q] = [curve((i - 1) / steps), curve(i / steps)];
    walk.push(walk[i - 1] + Math.hypot(q[0] - p[0], q[1] - p[1]));
  }
  let k = 0;
  const points = Array.from({ length: count }, (_, i) => {
    const target = count === 1 ? 0 : (i / (count - 1)) * walk[steps];
    while (k < steps && walk[k] < target) k++;
    return curve(k / steps);
  });
  return { points, gap: walk[steps] / Math.max(1, count - 1) };
}

function record(cx: number, cy: number, R: number, colors: RecapColors) {
  const disc = "#1b1016";
  const grooves = Array.from({ length: 15 }, (_, i) => `<circle cx="${cx}" cy="${cy}" r="${f(R * (0.36 + i * 0.042))}" fill="none" stroke="#fff" stroke-opacity=".09" stroke-width="2"/>`).join("");
  return `<circle cx="${cx}" cy="${cy}" r="${R}" fill="${disc}"/>${grooves}
    <circle cx="${cx}" cy="${cy}" r="${f(R * 0.29)}" fill="${colors.a}"/><circle cx="${cx}" cy="${cy}" r="${f(R * 0.18)}" fill="none" stroke="${disc}" stroke-opacity=".28" stroke-width="3"/><circle cx="${cx}" cy="${cy}" r="${f(R * 0.035)}" fill="${colors.bg}"/>`;
}

// Pist: iç içe kulvarlar. Parça boyu, hepsinin kulvarlara sığdığı en büyük boydur.
const TRACK = { cx: 540, cy: 734, half: 142, outer: 322 };
function track(count: number, colors: RecapColors) {
  const lane = (radius: number) => `<rect x="${f(TRACK.cx - TRACK.half - radius)}" y="${f(TRACK.cy - radius)}" width="${f(2 * (TRACK.half + radius))}" height="${f(2 * radius)}" rx="${f(radius)}"`;
  let r = 74, lanes: number[] = [];
  const perimeter = (radius: number) => 4 * TRACK.half + 2 * Math.PI * radius;
  for (; r > 6; r -= 1) {
    lanes = [];
    for (let radius = TRACK.outer; radius >= r * 0.9; radius -= r * 2.35) lanes.push(radius);
    if (lanes.reduce((sum, radius) => sum + Math.floor(perimeter(radius) / (r * 2.2)), 0) >= count) break;
  }
  const total = lanes.reduce((sum, radius) => sum + perimeter(radius), 0);
  let left = count;
  const points = lanes.flatMap((radius, index) => {
    const share = index === lanes.length - 1 ? left : Math.min(left, Math.round((count * perimeter(radius)) / total), Math.floor(perimeter(radius) / (r * 2.2)));
    left -= share;
    return Array.from({ length: share }, (_, i): Point => {
      const straight = 2 * TRACK.half, arc = Math.PI * radius;
      let d = (i / share) * perimeter(radius);
      if (d < straight) return [TRACK.cx - TRACK.half + d, TRACK.cy + radius];
      d -= straight;
      if (d < arc) return [TRACK.cx + TRACK.half + Math.sin(d / radius) * radius, TRACK.cy + Math.cos(d / radius) * radius];
      d -= arc;
      if (d < straight) return [TRACK.cx + TRACK.half - d, TRACK.cy - radius];
      d -= straight;
      return [TRACK.cx - TRACK.half - Math.sin(d / radius) * radius, TRACK.cy - Math.cos(d / radius) * radius];
    });
  });
  const lines = `${lane(TRACK.outer + 66)} fill="${mix(colors.bg, colors.ink, 0.1)}"/>` + lanes.map((radius) => `${lane(radius)} fill="none" stroke="${colors.ink}" stroke-opacity=".22" stroke-width="3"/>`).join("");
  return lines + points.map((point, i) => token("saha", point, r, i, colors)).join("");
}

// Yazının çevresine serpilen konfeti. Rastgelelik sabittir: aynı kare her üretimde aynı çıkar.
function scatter(count: number, colors: RecapColors, clear: { top: number; bottom: number }) {
  const halton = (index: number, base: number) => { let result = 0, share = 1; for (let i = index; i > 0; i = Math.floor(i / base)) { share /= base; result += share * (i % base); } return result; };
  for (let r = count < 12 ? 130 : 74; r >= 8; r -= 2) {
    const points: Point[] = [];
    for (let i = 1; i < 2600 && points.length < count; i++) {
      const point: Point = [r + 12 + halton(i, 2) * (WIDTH - 2 * r - 24), 340 + r + halton(i, 3) * (1350 - r)];
      if (point[1] > clear.top - r * 1.2 && point[1] < clear.bottom + r * 1.2) continue;
      if (points.every((other) => Math.hypot(other[0] - point[0], other[1] - point[1]) > r * 2.25)) points.push(point);
    }
    if (points.length === count) return points.map((point, i) => token("kutlama", point, r, i, colors)).join("");
  }
  return "";
}

// Yazının durduğu yer: sahne ve plakta üstte, sahada altta, kutlamada (sayı karelerinde) ortada.
export type TextPlace = "top" | "bottom" | "middle";
export function textPlace(template: RecapTemplate, art: RecapArt): TextPlace {
  if (art.kind === "list" || art.kind === "facts") return "top";
  if (template === "saha") return "bottom";
  return template === "kutlama" && (art.kind === "count" || art.kind === "hero") ? "middle" : "top";
}

export const WEEK_X = (day: number) => 126 + day * 138;

export function drawArt(template: RecapTemplate, art: RecapArt, colors: RecapColors): string {
  // Çizimin ortası: yazı alttaysa üst yarı, üstteyse alt yarı.
  const cy = template === "saha" ? 734 : 1366;
  switch (art.kind) {
    case "hero": {
      if (template === "sahne") return `<circle cx="540" cy="1400" r="560" fill="${mix(colors.bg, colors.ink, 0.1)}"/>` + dancer([540, 1370], 380, 0, colors.b, colors.a);
      if (template === "plak") return record(640, 1430, 610, colors);
      if (template === "saha") return track(0, colors) + ball([540, 734], 268, 1, colors.a, "#3a1020");
      return scatter(44, colors, { top: 640, bottom: 1240 });
    }
    case "count": {
      const shown = Math.max(1, Math.round(art.count / tokenStep(art.count)));
      if (template === "saha") return track(shown, colors);
      if (template === "kutlama") return scatter(shown, colors, { top: 640, bottom: 1290 });
      if (template === "plak") {
        const turns = Math.max(0.92, Math.sqrt(shown * 0.12));
        const { points, gap } = along((t) => {
          const a = -Math.PI / 2 + t * turns * Math.PI * 2, R = 350 - 178 * t;
          return [540 + Math.cos(a) * R, cy + Math.sin(a) * R];
        }, shown);
        const r = Math.min(42, gap * 0.42, (178 / turns) * 0.42);
        return record(540, cy, 400, colors) + points.map((point, i) => token("plak", point, r, i, colors, i === shown - 1)).join("");
      }
      const { points, r } = sunflower(shown, 540, cy, 400);
      return points.map((point, i) => token("sahne", point, r, i, colors)).join("");
    }
    case "week": {
      const max = Math.max(...art.counts), step = tokenStep(max, 12), best = art.counts.indexOf(max);
      const base = cy + (template === "saha" ? 262 : 270), tall = Math.ceil(max / step), r = Math.min(60, 600 / (tall * 2.1));
      return art.counts.map((count, day) => {
        // Az dersi olan gün boş görünmesin: sıfır değilse en az bir parça.
        const pieces = count === 0 ? 0 : Math.max(1, Math.round(count / step));
        if (pieces === 0) return `<circle cx="${WEEK_X(day)}" cy="${base}" r="7" fill="${colors.ink}" opacity=".35"/>`;
        return Array.from({ length: pieces }, (_, i) => token(template, [WEEK_X(day), base - i * r * 2.1], r, i + day, colors, day === best)).join("");
      }).join("");
    }
    case "streak": {
      const curve = (t: number): Point => [110 + 860 * t, cy + Math.sin(t * Math.PI * 3) * 250];
      const shown = Math.min(art.count, 60);
      const { points } = along(curve, shown);
      const nearest = Math.min(...points.slice(1).map((point, i) => Math.hypot(point[0] - points[i][0], point[1] - points[i][1])));
      const path = `M${Array.from({ length: 160 }, (_, i) => curve(i / 159).map(f).join(",")).join("L")}`;
      return `<path d="${path}" fill="none" stroke="${colors.ink}" stroke-width="8" stroke-linecap="round"/>` +
        points.map((point, i) => token(template, point, Math.min(96, nearest * 0.48), i, colors)).join("");
    }
    case "list":
    case "facts":
      return Array.from({ length: 7 }, (_, i) => token(template, [WEEK_X(i), 1600], 58, i, colors)).join("");
  }
}
