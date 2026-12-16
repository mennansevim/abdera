// Gösterim biçimleri. Veritabanı UTC tutar (CLAUDE.md "Zaman"); okulun saati Europe/Istanbul'dur ve
// telefonun kendi saat dilimi farklı olsa da (yurt dışındaki veli) ders saati okulun saatiyle gösterilir.
export const SCHOOL_TIME_ZONE = process.env.EXPO_PUBLIC_SCHOOL_TIME_ZONE ?? 'Europe/Istanbul';

const time = new Intl.DateTimeFormat('tr-TR', { hour: '2-digit', minute: '2-digit', timeZone: SCHOOL_TIME_ZONE });
const dayLong = new Intl.DateTimeFormat('tr-TR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: SCHOOL_TIME_ZONE });
const dayShort = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'short', timeZone: SCHOOL_TIME_ZONE });
const ymd = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: SCHOOL_TIME_ZONE });

export const formatTime = (iso: string) => time.format(new Date(iso));
export const formatDayLong = (iso: string) => dayLong.format(new Date(iso));
export const formatDayShort = (iso: string) => dayShort.format(new Date(iso));

// Okul saatine göre takvim günü: "2026-12-11". Gruplama ve "bugün" karşılaştırması bununla yapılır.
export const schoolDate = (value: Date | string) => ymd.format(typeof value === 'string' ? new Date(value) : value);

// Saatsiz tarih ("2026-12-11") - gün kaymasın diye öğlene sabitlenir.
export const formatDateOnly = (isoDate: string) =>
  new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${isoDate}T12:00:00Z`));

// Telafi hakkının son kullanılabilir günü. expiresAt hariç sınırdır (çoğunlukla ertesi günün gece yarısı).
export const formatLastDay = (expiresAt: string) => formatDateOnly(schoolDate(new Date(new Date(expiresAt).getTime() - 1)));

// Kuruş varsa yazılır: veli yuvarlanmış tutarı havale ederse ödeme aidatla birebir eşleşmez.
export function formatMoney(value: number, currency = 'TRY') {
  return new Intl.NumberFormat('tr-TR', { style: 'currency', currency, minimumFractionDigits: Number.isInteger(value) ? 0 : 2, maximumFractionDigits: 2 }).format(value);
}

export const isCyclePeriod = (period: string | null | undefined) => !!period && /^D\d{3}$/.test(period) && period !== 'D000';
export const cycleKey = (n: number) => `D${String(n).padStart(3, '0')}`;

export function formatPeriod(period: string | null | undefined) {
  if (!period) return 'Dönem';
  if (isCyclePeriod(period)) return `${Number(period.slice(1))}. dönem`;
  if (!/^\d{4}-\d{2}$/.test(period)) return period;
  return new Intl.DateTimeFormat('tr-TR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${period}-15T12:00:00Z`));
}

// Okul gününün başı/sonu, UTC instant olarak: takvim uçlarına `from`/`to` diye gider.
// İstanbul sabit UTC+3 (yaz saati yok); başka bir saat dilimi seçilirse bu ofset de değişmeli.
const SCHOOL_OFFSET = process.env.EXPO_PUBLIC_SCHOOL_UTC_OFFSET ?? '+03:00';
export const dayStartUtc = (date: string) => new Date(`${date}T00:00:00${SCHOOL_OFFSET}`).toISOString();

export function addDays(date: string, days: number) {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export const todaySchool = () => schoolDate(new Date());
