"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Fragment, useEffect, useState } from "react";
import { MobileAssistantButton, SidebarAssistantButton } from "@/components/assistant/assistant-launcher";
import { BrandMark, Icon, type IconName } from "@/components/icons";
import { NotificationBell, NotificationToasts } from "@/components/notification-bell";
import { WhatsNewDialog } from "@/components/whats-new";
import type { Me } from "@/lib/api";
import { useBankTransactions } from "@/lib/banking";
import { useNotifications } from "@/lib/messaging";
import { CURRENT_VERSION } from "@/lib/releases";
import { meDisplayName, meInitials, useLogout } from "@/lib/use-auth";
import { useSessionState } from "@/lib/use-session-state";
import { BUG_REPORT_HREF, isSettingsPath, SETTINGS_HREF, settingsPagesFor } from "./settings/settings-pages";

type NavItem = { href: string; label: string; icon: IconName; alert?: boolean; section: "Günlük" | "Eğitim" | "Planlama" | "Finans" | "İletişim" | "Ayarlar" };

const CORE_LINKS: NavItem[] = [
  { href: "/dashboard", label: "Bugün", icon: "home", section: "Günlük" },
  { href: "/dashboard/calendar", label: "Takvim", icon: "calendar", section: "Günlük" },
  { href: "/dashboard/students", label: "Öğrenciler", icon: "students", section: "Günlük" },
  { href: "/dashboard/progress", label: "Gelişim", icon: "activity", section: "Eğitim" },
  { href: "/dashboard/attendance", label: "Yoklama", icon: "check", section: "Eğitim" },
  { href: "/dashboard/teachers", label: "Öğretmenler", icon: "teachers", section: "Eğitim" },
  { href: "/dashboard/groups", label: "Grup dersleri", icon: "group", section: "Planlama" },
  { href: "/dashboard/shows", label: "Yıl Sonu Gösterisi", icon: "music", section: "Planlama" },
];

const ADMIN_LINKS: NavItem[] = [
  { href: "/dashboard/recap", label: "Yıl özeti", icon: "sparkles", section: "Planlama" },
  { href: "/dashboard/availability", label: "Müsaitlik", icon: "clock", section: "Planlama" },
  { href: "/dashboard/billing", label: "Aidatlar", icon: "wallet", section: "Günlük" },
  { href: "/dashboard/costs", label: "Gelir ve gider", icon: "cash-flow", section: "Finans" },
  { href: "/dashboard/banking", label: "Banka", icon: "bank", section: "Finans" },
  { href: "/dashboard/notifications", label: "Mesaj Merkezi", icon: "whatsapp", section: "İletişim" },
  { href: "/dashboard/guardians", label: "Veli girişleri", icon: "key", section: "İletişim" },
  { href: "/dashboard/benchmark", label: "Performans", icon: "chart", section: "Eğitim" },
];

// "Dikkat gereken kayıt" noktası önceden üç linkte de `alert: true` olarak sabit kodlanmıştı -
// hiçbir zaman sönmüyordu. Şimdi her link tam olarak dashboard'un "Bugün için her şey yolunda"
// kartının kullandığı sayılara bakıyor (Banka: NeedsReview; Mesaj Merkezi: Failed). Talepler
// menüden kalktı: sayfa Bugün ekranındaki kart ve zildeki bildirimden açılır. Yalnızca Admin bu
// linkleri gördüğü için sorgular Teacher oturumunda hiç çalışmasın diye `enabled` ile kapatılır.
function useAdminAlerts(enabled: boolean): Record<string, boolean> {
  const { data: bankItems } = useBankTransactions("NeedsReview", 1, 1, { enabled });
  const { data: failedNotifications } = useNotifications("Failed", 1, 1, { enabled });

  return {
    "/dashboard/banking": Boolean(bankItems?.items.length),
    "/dashboard/notifications": Boolean(failedNotifications?.totalCount),
  };
}

// Öğretmen kendi analizini görür; yönetici bir öğretmenin analizine Öğretmenler listesinden girer.
const TEACHER_ANALYSIS_LINK: NavItem = { href: "/dashboard/teachers/analysis", label: "Analizim", icon: "target", section: "Eğitim" };
// Eski "Sistem" bölümü (Bildirimlerim, Yedekleme, Hata bildir) Ayarlar ekranının içinde
// (docs/10-decisions.md BD1). Ayarlar tek başına kaldığı için bölüm başlığı yok; uzun yönetici
// menüsü kaydırıldığında da görünsün diye listenin değil kenar menüsünün altında sabit durur.
const SETTINGS_LINK: NavItem = { href: SETTINGS_HREF, label: "Ayarlar", icon: "settings", section: "Ayarlar" };

// Öğretmenler sayfası öğretmen isim/branş dizini olsa da - kullanıcı isteği üzerine öğretmen
// oturumundan tamamen kaldırıldı: bir öğretmenin okuldaki diğer öğretmenleri gezme ihtiyacı yok.
function mainLinksFor(isAdmin: boolean): NavItem[] {
  return isAdmin ? [...CORE_LINKS, ...ADMIN_LINKS] : [...CORE_LINKS.filter((link) => link.href !== "/dashboard/teachers"), TEACHER_ANALYSIS_LINK];
}

// Hata bildir formunun "Hangi sayfada?" listesi menüden ve Ayarlar'ın alt sayfalarından türer -
// ayrıca elle tutulan bir liste olsaydı yeni sayfa eklendiğinde unutulurdu.
export function navPagesFor(isAdmin: boolean): { href: string; label: string }[] {
  return [...mainLinksFor(isAdmin), ...settingsPagesFor(isAdmin).filter((page) => page.href !== BUG_REPORT_HREF), SETTINGS_LINK]
    .map(({ href, label }) => ({ href, label }));
}
// Yönetici menüsü ekrana sığmıyor: her gün açılanlar ile uyarı noktası taşıyan Banka ve Mesaj
// Merkezi kaydırmadan görünsün diye üstte (docs/10-decisions.md BB).
const SECTION_ORDER: NavItem["section"][] = ["Günlük", "Finans", "İletişim", "Eğitim", "Planlama"];
const sidebarStorageOptions = { decode: (value: string) => value === "true" };

function isActive(pathname: string, href: string) {
  if (href === SETTINGS_HREF) return isSettingsPath(pathname);
  return href === "/dashboard" ? pathname === href : pathname.startsWith(href);
}

export function AppShell({ me, children }: { me: Me; children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const logout = useLogout();
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isOnline, setIsOnline] = useState(true);
  const [sidebarCollapsed, setSidebarCollapsed] = useSessionState("abdera:sidebar-collapsed", false, sidebarStorageOptions);
  const isAdmin = me.role === "Admin";
  const alerts = useAdminAlerts(isAdmin);
  const links = mainLinksFor(isAdmin)
    .map((link) => (alerts[link.href] ? { ...link, alert: true } : link))
    .sort((a, b) => SECTION_ORDER.indexOf(a.section) - SECTION_ORDER.indexOf(b.section));
  const navItem = (href: string) => links.find((link) => link.href === href)!;
  // Ayarlar bağlantısı bulunulan sayfayı taşır, Ayarlar da onu Hata bildir'e geçirir: form,
  // sorunun yaşandığı sayfa seçili açılır (W1).
  const settingsHref = isSettingsPath(pathname) ? SETTINGS_HREF : `${SETTINGS_HREF}?from=${encodeURIComponent(pathname)}`;
  const mobilePrimary: NavItem[] = me.role === "Admin"
    // Yöneticinin gün içinde en çok açtığı dört ekran; Mesaj Merkezi "Daha Fazla"ya taşındı.
    ? [navItem("/dashboard"), navItem("/dashboard/calendar"), navItem("/dashboard/billing"), navItem("/dashboard/students")]
    : [
        { ...navItem("/dashboard"), label: "Bugün" },
        { ...navItem("/dashboard/calendar"), label: "Takvimim" },
        { ...navItem("/dashboard/students"), label: "Öğrenciler" },
        { ...navItem("/dashboard/progress"), label: "Gelişim" },
      ];

  useEffect(() => {
    if (!isMenuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setIsMenuOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isMenuOpen]);

  useEffect(() => {
    const update = () => setIsOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  function handleLogout() {
    logout.mutate(undefined, { onSuccess: () => router.replace("/login") });
  }

  return (
    // Menü kapatılınca tamamen kaybolmaz, dar bir ikon şeridine iner; aç/kapa düğmesi
    // (« / ») şeridin kendi üstünde durur (kullanıcı isteği: "ayrı bir buton olarak değil").
    <div className={`min-h-dvh bg-[var(--background)] lg:grid ${sidebarCollapsed ? "lg:grid-cols-[4.5rem_minmax(0,1fr)]" : "lg:grid-cols-[15rem_minmax(0,1fr)]"}`}>
      <aside id="desktop-sidebar" className={`sticky top-0 hidden h-dvh flex-col overflow-hidden bg-[linear-gradient(160deg,var(--sidebar-from)_0%,#c15a4a_45%,var(--sidebar-to)_100%)] py-5 text-white lg:flex ${sidebarCollapsed ? "px-2" : "px-3"}`}>
        <div className={`mb-6 flex shrink-0 items-center ${sidebarCollapsed ? "flex-col gap-3" : "justify-between gap-2 pl-2"}`}>
          <Link href="/dashboard" className="min-w-0 text-white" aria-label="Abdera ana sayfa"><BrandMark compact={sidebarCollapsed} /></Link>
          <button
            type="button"
            onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
            aria-expanded={!sidebarCollapsed}
            aria-controls="desktop-sidebar"
            aria-label={sidebarCollapsed ? "Menüyü genişlet" : "Menüyü daralt"}
            title={sidebarCollapsed ? "Menüyü genişlet" : "Menüyü daralt"}
            className="pressable grid h-9 w-9 shrink-0 place-items-center rounded-lg text-white/80 hover:bg-white/15 hover:text-white"
          >
            <Icon name={sidebarCollapsed ? "chevrons-right" : "chevrons-left"} className="h-4 w-4" />
          </button>
        </div>
        <SidebarAssistantButton collapsed={sidebarCollapsed} />
        <nav className="min-h-0 flex flex-1 flex-col gap-1 overflow-y-auto overscroll-contain pr-1 [scrollbar-color:rgba(255,255,255,.35)_transparent] [scrollbar-width:thin]" aria-label="Ana menü">
          {links.map((link, index) => (
            <Fragment key={link.href}>
            {(index === 0 || links[index - 1]?.section !== link.section) && (sidebarCollapsed
              ? index > 0 && <span className="mx-2 my-1.5 h-px bg-white/20" aria-hidden="true" />
              : <span className="mb-0.5 mt-2 px-3 text-[.75rem] font-bold uppercase tracking-[.12em] text-white/55 first:mt-0">{link.section}</span>)}
            <SidebarLink link={link} href={link.href} active={isActive(pathname, link.href)} collapsed={sidebarCollapsed} />
            </Fragment>
          ))}
        </nav>
        <div className="mt-3 shrink-0 border-t border-white/25 pt-3">
          <SidebarLink link={SETTINGS_LINK} href={settingsHref} active={isSettingsPath(pathname)} collapsed={sidebarCollapsed} />
          <div className={`mt-1 flex items-center rounded-xl py-2 ${sidebarCollapsed ? "flex-col gap-1.5 px-0" : "gap-2.5 px-2"}`}>
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/25 text-xs font-bold" title={sidebarCollapsed ? meDisplayName(me) : undefined}>
              {meInitials(me)}
            </span>
            {!sidebarCollapsed && <span className="min-w-0 flex-1">
              <span className="block truncate text-xs font-bold">{meDisplayName(me)}</span>
              <span className="block text-[.75rem] text-white/70">{me.role === "Admin" ? "Yönetici" : "Öğretmen"}</span>
            </span>}
            <NotificationBell />
            <button onClick={handleLogout} disabled={logout.isPending} className="pressable grid h-11 w-11 place-items-center rounded-lg text-white/75 hover:bg-white/15 hover:text-white" aria-label="Çıkış yap">
              <Icon name="logout" className="h-4 w-4" />
            </button>
          </div>
          <Link
            href="/dashboard/releases"
            aria-label={`Sürüm ${CURRENT_VERSION} - yenilikler`}
            title={sidebarCollapsed ? `Sürüm ${CURRENT_VERSION} - yenilikler` : undefined}
            className={`pressable mt-1 flex min-h-8 items-center gap-1.5 rounded-lg text-[.75rem] font-semibold text-white/65 hover:bg-white/10 hover:text-white ${sidebarCollapsed ? "justify-center" : "px-2"}`}
          >
            <Icon name="sparkles" className="h-3.5 w-3.5 shrink-0" />
            {!sidebarCollapsed && <span className="truncate">Sürüm {CURRENT_VERSION} · Yenilikler</span>}
          </Link>
        </div>
      </aside>

      <div className="min-w-0">
        {!isOnline && (
          <div role="status" className="sticky top-0 z-40 flex min-h-11 items-center justify-center gap-2 bg-[var(--warning-soft)] px-4 text-center text-xs font-bold text-[var(--warning-strong)]">
            <Icon name="alert-triangle" className="h-4 w-4 shrink-0" /> İnternet bağlantısı yok. Yazdıkların ekranda korunur; bağlantı gelince yeniden deneyebilirsin.
          </div>
        )}
        <header className={`${me.role === "Teacher" ? "hidden" : "flex"} sticky top-0 z-30 h-16 items-center justify-between border-b border-black/5 bg-[rgba(248,246,241,.82)] px-4 backdrop-blur-xl lg:hidden`}>
          <Link href="/dashboard" className="text-[var(--brand-strong)]"><BrandMark /></Link>
          <div className="flex items-center gap-2">
            <NotificationBell variant="header" />
            <button onClick={() => setIsMenuOpen(true)} className="pressable grid h-11 w-11 place-items-center rounded-xl border border-[var(--line)] bg-white text-[var(--brand-strong)]" aria-label="Tüm menüyü aç" aria-expanded={isMenuOpen}>
              <Icon name="menu" className="h-5 w-5" />
            </button>
          </div>
        </header>
        <NotificationToasts />
        <WhatsNewDialog me={me} />
        <MobileAssistantButton />

        <main className={`mx-auto w-full max-w-[94rem] px-4 pb-24 sm:px-6 lg:min-h-dvh lg:px-6 lg:pb-8 lg:pt-5 xl:px-8 ${me.role === "Teacher" ? "min-h-dvh pt-4" : "min-h-[calc(100dvh-4rem)] pt-5"}`}>
          {children}
        </main>

        {/* 320px'lik telefonda (iPhone SE) öğretmenin altı sekmesi ~53px'e düşer: yazı küçülür ki
            "Takvimim"/"Öğrenciler" kesilmesin. */}
        {/* Öğretmende üst çubuk gizli (yalnızca alt menü var) - ders taşıma bildirimi her
            ekranda görünsün diye zil buraya bir sekme olarak giriyor. */}
        <nav className={`fixed inset-x-0 bottom-0 z-30 grid ${me.role === "Teacher" ? "grid-cols-6" : "grid-cols-5"} border-t border-black/5 bg-[rgba(255,253,249,.94)] px-1 pb-[max(.35rem,env(safe-area-inset-bottom))] pt-1 backdrop-blur-2xl lg:hidden`} aria-label="Mobil ana menü">
          {mobilePrimary.map((link) => <MobileNavLink key={link.href} link={link} active={isActive(pathname, link.href)} />)}
          {me.role === "Teacher" && <NotificationBell variant="mobile" />}
          {/* Banka / Mesaj Merkezi uyarısı alt çubukta görünmeyen bir sayfadaysa nokta "Daha Fazla"ya düşer. */}
          <button onClick={() => setIsMenuOpen(true)} className="pressable relative flex min-h-14 flex-col items-center justify-center gap-1 rounded-xl text-[.75rem] font-medium text-[var(--muted)] max-[359px]:text-[.66rem]" aria-label={me.role === "Admin" ? "Daha fazla menü" : "Profili aç"}>
            {Object.values(alerts).some(Boolean) && <span className="absolute right-[calc(50%-1rem)] top-2 h-2 w-2 rounded-full bg-[var(--danger)]" aria-label="Dikkat gereken kayıtlar olabilir" />}
            <Icon name={me.role === "Admin" ? "more" : "teachers"} className="h-[1.05rem] w-[1.05rem]" /><span>{me.role === "Admin" ? "Daha Fazla" : "Profil"}</span>
          </button>
        </nav>
      </div>

      {isMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button aria-label="Menüyü kapat" onClick={() => setIsMenuOpen(false)} className="absolute inset-0 bg-[#171320]/35 backdrop-blur-[2px]" />
          <section className="absolute inset-y-0 right-0 flex w-[min(22rem,88vw)] flex-col bg-[var(--surface)] shadow-[-24px_0_60px_rgba(30,22,53,.18)]" role="dialog" aria-modal="true" aria-label="Uygulama menüsü">
            <div className="flex items-center justify-between border-b border-[var(--line)] px-5 py-4">
              <BrandMark />
              <button onClick={() => setIsMenuOpen(false)} className="pressable grid h-11 w-11 place-items-center rounded-xl hover:bg-black/5" aria-label="Menüyü kapat"><Icon name="close" className="h-5 w-5" /></button>
            </div>
            <nav className="flex-1 space-y-1 overflow-y-auto p-3">
              {links.map((link, index) => (
                <Fragment key={link.href}>
                {(index === 0 || links[index - 1]?.section !== link.section) && <span className="mb-1 mt-3 block px-3 text-[.75rem] font-bold uppercase tracking-[.1em] text-[var(--muted)] first:mt-1">{link.section}</span>}
                <DrawerLink link={link} href={link.href} active={isActive(pathname, link.href)} onNavigate={() => setIsMenuOpen(false)} />
                </Fragment>
              ))}
              <div className="mt-3 border-t border-[var(--line)] pt-2">
                <DrawerLink link={SETTINGS_LINK} href={settingsHref} active={isSettingsPath(pathname)} onNavigate={() => setIsMenuOpen(false)} />
              </div>
            </nav>
            <div className="border-t border-[var(--line)] p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
              <p className="truncate text-sm font-semibold">{meDisplayName(me)}</p>
              <p className="mt-0.5 text-xs text-[var(--muted)]">{me.email} · {me.role === "Admin" ? "Yönetici" : "Öğretmen"}</p>
              <button onClick={handleLogout} className="pressable mt-4 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-[var(--line)] bg-white text-sm font-semibold text-[#5c4d3f] hover:border-[#e0c39d]">
                <Icon name="logout" className="h-4 w-4" /> Çıkış yap
              </button>
              <Link href="/dashboard/releases" onClick={() => setIsMenuOpen(false)} className="pressable mt-2 flex min-h-11 items-center justify-center gap-1.5 rounded-xl text-xs font-semibold text-[var(--muted)] hover:text-[var(--brand)]">
                <Icon name="sparkles" className="h-3.5 w-3.5" /> Sürüm {CURRENT_VERSION} · Yenilikler
              </Link>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

function SidebarLink({ link, href, active, collapsed }: { link: NavItem; href: string; active: boolean; collapsed: boolean }) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      aria-label={collapsed ? link.label : undefined}
      title={collapsed ? link.label : undefined}
      className={`pressable group relative flex min-h-11 items-center gap-3 rounded-2xl text-sm font-bold ${collapsed ? "justify-center px-0" : "px-3"} ${
        active
          ? "bg-white text-[var(--brand-strong)] shadow-[0_4px_14px_rgba(0,0,0,.12)]"
          : "text-white/85 hover:bg-white/10 hover:text-white"
      }`}
    >
      <Icon name={link.icon} className="h-[1.1rem] w-[1.1rem] shrink-0" />
      {!collapsed && <span className="truncate">{link.label}</span>}
      {link.alert && <span className={`h-2 w-2 rounded-full bg-[#ffe27a] ring-1 ring-black/10 ${collapsed ? "absolute right-2 top-2" : "ml-auto"}`} aria-label="Dikkat gereken kayıtlar olabilir" />}
    </Link>
  );
}

function DrawerLink({ link, href, active, onNavigate }: { link: NavItem; href: string; active: boolean; onNavigate: () => void }) {
  return (
    <Link href={href} onClick={onNavigate} aria-current={active ? "page" : undefined} className={`pressable flex min-h-12 items-center gap-3 rounded-xl px-3 text-sm font-medium ${active ? "bg-[var(--brand-soft)] text-[var(--brand-strong)]" : "text-[#5c4d3f] hover:bg-black/[.035]"}`}>
      <Icon name={link.icon} className="h-5 w-5" /><span>{link.label}</span>{link.alert && <span className="ml-auto h-1.5 w-1.5 rounded-full bg-[var(--danger)]" />}
    </Link>
  );
}

function MobileNavLink({ link, active }: { link: NavItem; active: boolean }) {
  return (
    <Link href={link.href} aria-current={active ? "page" : undefined} className={`pressable flex min-h-14 min-w-0 flex-col items-center justify-center gap-1 rounded-xl text-[.75rem] font-medium max-[359px]:text-[.66rem] ${active ? "text-[var(--brand)]" : "text-[var(--muted)]"}`}>
      <Icon name={link.icon} className="h-[1.05rem] w-[1.05rem]" /><span className="max-w-full truncate">{link.label}</span>
    </Link>
  );
}
