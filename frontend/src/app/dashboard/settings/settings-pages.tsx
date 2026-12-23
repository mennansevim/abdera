import Link from "next/link";
import { Icon, type IconName } from "@/components/icons";

// Menünün eski "Sistem" bölümü (docs/10-decisions.md BD1): seyrek açılan bu sayfalar kenar
// menüsünde değil, Ayarlar ekranının başındaki listede durur. Adresleri değişmedi; menü bu
// listeyi yalnızca "Ayarlar seçili mi" ve Hata bildir'in sayfa listesi için okur.
export interface SettingsPage {
  href: string;
  label: string;
  description: string;
  icon: IconName;
  adminOnly?: boolean;
}

export const SETTINGS_HREF = "/dashboard/settings";
export const BUG_REPORT_HREF = "/dashboard/bug-report";

export const SETTINGS_PAGES: SettingsPage[] = [
  // Bildirimlerim (AN): öğretmen ve yönetici kendi WhatsApp/e-posta tercihini yönetir.
  { href: "/dashboard/my-notifications", label: "Bildirimlerim", description: "Hangi haberi WhatsApp'tan ya da e-postayla alacağını seç.", icon: "bell" },
  { href: "/dashboard/settings/import", label: "Excel ile aktar", description: "Öğrenci, veli, kurs kaydı ve geçmiş ödemeleri toplu al ya da tüm veriyi indir.", icon: "download", adminOnly: true },
  { href: "/dashboard/backups", label: "Yedekleme", description: "Günlük yedekler, elle yedek alma ve sistemin sağlık durumu.", icon: "database", adminOnly: true },
  // Hata bildir (W): veli hariç herkeste. Veli /parent altında ayrı bir kabukta olduğu için görmez.
  { href: BUG_REPORT_HREF, label: "Hata bildir", description: "Bir şey çalışmıyorsa ya da bir önerin varsa yaz.", icon: "bug" },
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
