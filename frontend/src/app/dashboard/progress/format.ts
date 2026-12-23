const DATE_FORMATTER = new Intl.DateTimeFormat("tr-TR", { day: "numeric", month: "long", year: "numeric" });
const SHORT_DATE_FORMATTER = new Intl.DateTimeFormat("tr-TR", { day: "numeric", month: "short" });

export function formatDate(value: string, short = false) {
  return (short ? SHORT_DATE_FORMATTER : DATE_FORMATTER).format(new Date(value));
}

export function formatTime(value: string) {
  return new Date(value).toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });
}

export function difficultyLabel(value: number | null) {
  if (!value) return "Belirtilmedi";
  return value <= 2 ? "Başlangıç" : value <= 3 ? "Orta" : value <= 4 ? "İleri" : "Ustalık";
}
