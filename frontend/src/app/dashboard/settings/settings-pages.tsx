import Link from "next/link";
import { Icon, type IconName } from "@/components/icons";

// Ayarlar'dan açılan ayrı sayfalar (docs/10-decisions.md BD1, BF): kenar menüsünde değil,
// Ayarlar'daki satırlarda dururlar. Menü bu listeyi "Ayarlar seçili mi" ve Hata bildir'in
// sayfa listesi için okur.
export interface SettingsPage {
  href: string;
  label: string;
  icon: IconName;
  adminOnly?: boolean;
}

export const SETTINGS_HREF = "/dashboard/settings";
export const BUG_REPORT_HREF = "/dashboard/bug-report";

export const SETTINGS_PAGES: SettingsPage[] = [
  { href: "/dashboard/settings/import", label: "Excel ile aktar", icon: "download", adminOnly: true },
  { href: "/dashboard/backups", label: "Yedekleme", icon: "database", adminOnly: true },
  { href: "/dashboard/settings/maintenance", label: "Enstrüman bakımı", icon: "music", adminOnly: true },
  // Hata bildir (W): veli hariç herkeste. Veli /parent altında ayrı bir kabukta olduğu için görmez.
  { href: BUG_REPORT_HREF, label: "Hata bildir", icon: "bug" },
];

export function settingsPagesFor(isAdmin: boolean) {
  return SETTINGS_PAGES.filter((page) => isAdmin || !page.adminOnly);
}

export function isSettingsPath(pathname: string) {
  return pathname.startsWith(SETTINGS_HREF) || SETTINGS_PAGES.some((page) => pathname.startsWith(page.href));
}

// Ayarlar'dan açılan sayfaların başlığındaki dönüş bağlantısı.
export function SettingsBackLink() {
  return <Link href={SETTINGS_HREF} className="btn btn-quiet"><Icon name="arrow-left" className="h-4 w-4" />Ayarlar</Link>;
}
