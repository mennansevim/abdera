"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useState, useSyncExternalStore } from "react";
import { TeacherAvailabilityDays } from "@/components/teacher-availability-days";
import { Badge, PageHeader, Panel, Segmented } from "@/components/ui";
import type { Me } from "@/lib/api";
import { useAwaitingMe, useBugReports } from "@/lib/bug-reports";
import { applyFontSizePreference, FONT_SIZE_CHANGE_EVENT, readFontSizePreference, type FontSizePreference } from "@/lib/font-size";
import { useSystemHealth } from "@/lib/ops";
import { useInstrumentMaintenanceSettings } from "@/lib/people";
import { meDisplayName, meInitials, useMe } from "@/lib/use-auth";
import { ChangePasswordForm } from "../change-password-form";
import { DisplayNameForm } from "../display-name-form";
import { NotificationSettings } from "./notification-settings";
import { EditableRow, LinkRow } from "./setting-row";
import { BUG_REPORT_HREF } from "./settings-pages";

const FONT_SIZE_OPTIONS: Array<{ value: FontSizePreference; label: string }> = [
  { value: "small", label: "Küçük" },
  { value: "standard", label: "Standart" },
  { value: "large", label: "Büyük" },
];

type Editing = "name" | "password" | "phone" | null;

// Ayarlar (docs/10-decisions.md BF): her satır şu anki değeri gösterir, form yalnızca istenince
// ve yerinde açılır. Aynı anda tek form açıktır.
// useSearchParams App Router'da bir Suspense sınırı ister.
export default function SettingsPage() {
  return <Suspense><SettingsScreen /></Suspense>;
}

function SettingsScreen() {
  const { data: me } = useMe();
  if (!me) return null;
  return <SettingsContent me={me} />;
}

function SettingsContent({ me }: { me: Me }) {
  const [editing, setEditing] = useState<Editing>(null);
  const isAdmin = me.role === "Admin";

  return (
    <div className="mx-auto max-w-3xl space-y-3 xl:max-w-6xl">
      <PageHeader title="Ayarlar" />
      <RequiredPasswordCard me={me} />
      <div className="grid items-start gap-3 xl:grid-cols-2">
        <div className="min-w-0 space-y-3">
          <AccountPanel me={me} editing={editing} onEditingChange={setEditing} />
          <NotificationSettings editingPhone={editing === "phone"} onEditingPhoneChange={(open) => setEditing(open ? "phone" : null)} />
        </div>
        <div className="min-w-0 space-y-3">
          {/* Öğretmen kendi uygunluk penceresini buradan açıp kapatır (docs/10-decisions.md K1).
              Öğretmenler ekranı Admin'e özel olduğu için öğretmenin ulaşabildiği tek yüzey
              Ayarlar; yönetici aynı denetimi öğretmen kartından kullanır. */}
          {me.role === "Teacher" && me.teacherId && (
            <Panel title="Uygun günlerim" meta="Kapalı güne ders yerleştirilmez">
              <TeacherAvailabilityDays teacherId={me.teacherId} self />
            </Panel>
          )}
          {isAdmin && <SchoolPanel />}
          <HelpPanel isAdmin={isAdmin} />
        </div>
      </div>
    </div>
  );
}

// Geçici şifreyle gelen kişi buraya yönlendirilir (login/page.tsx, BD2): form en üstte ve açık
// durur. Gösterilip gösterilmeyeceği ekran açılırken bir kez seçilir ki kayıttan sonra
// "Şifren güncellendi" yazısı kartla birlikte kaybolmasın.
function RequiredPasswordCard({ me }: { me: Me }) {
  const { refetch } = useMe();
  const [show] = useState(me.mustChangePassword);
  const [saved, setSaved] = useState(false);
  if (!show) return null;

  return (
    <Panel title="Kalıcı şifreni belirle">
      {saved ? (
        <p role="status" className="text-sm font-semibold text-[var(--success-strong)]">Şifren güncellendi.</p>
      ) : (
        <>
          <p className="mb-3 text-sm">Geçici şifreyle girdin. Güvenliğin için önce kendi şifreni belirle.</p>
          <ChangePasswordForm onDone={() => { setSaved(true); void refetch(); }} />
        </>
      )}
    </Panel>
  );
}

function AccountPanel({ me, editing, onEditingChange }: { me: Me; editing: Editing; onEditingChange: (editing: Editing) => void }) {
  const [saved, setSaved] = useState<"name" | "password" | null>(null);
  const fontSize = useSyncExternalStore(
    (onStoreChange) => {
      window.addEventListener(FONT_SIZE_CHANGE_EVENT, onStoreChange);
      return () => window.removeEventListener(FONT_SIZE_CHANGE_EVENT, onStoreChange);
    },
    readFontSizePreference,
    () => "standard" as FontSizePreference,
  );

  function finish(row: "name" | "password") {
    onEditingChange(null);
    setSaved(row);
  }

  function toggle(row: "name" | "password", open: boolean) {
    setSaved(null);
    onEditingChange(open ? row : null);
  }

  return (
    <Panel title="Hesabım" flush>
      <div className="divide-y divide-[var(--line)]">
        <EditableRow
          leading={<span aria-hidden className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[var(--brand-soft)] text-sm font-bold text-[var(--brand-strong)]">{meInitials(me)}</span>}
          label={meDisplayName(me)}
          value={<><span className="block truncate" title={me.email}>{me.email}</span>{me.role === "Admin" ? "Yönetici" : "Öğretmen"}</>}
          message={saved === "name" ? "Görünen adın güncellendi." : null}
          editLabel="Adı değiştir"
          open={editing === "name"}
          onOpenChange={(open) => toggle("name", open)}
        >
          <DisplayNameForm me={me} onDone={() => finish("name")} />
        </EditableRow>
        {!me.mustChangePassword && (
          <EditableRow
            label="Şifre"
            message={saved === "password" ? "Şifren güncellendi." : null}
            open={editing === "password"}
            onOpenChange={(open) => toggle("password", open)}
          >
            <ChangePasswordForm onDone={() => finish("password")} />
          </EditableRow>
        )}
        <div className="flex min-h-14 flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-2.5">
          <div className="min-w-0">
            <p className="text-sm font-bold">Yazı boyutu</p>
            <p className="text-meta">Yalnızca bu cihazda geçerli</p>
          </div>
          <Segmented label="Yazı boyutu" options={FONT_SIZE_OPTIONS} value={fontSize} onChange={applyFontSizePreference} />
        </div>
      </div>
    </Panel>
  );
}

function SchoolPanel() {
  const { data: health } = useSystemHealth();
  const { data: maintenance } = useInstrumentMaintenanceSettings();
  const next = maintenance
    ?.filter((setting) => setting.isEnabled)
    .sort((a, b) => a.nextReminderAt.localeCompare(b.nextReminderAt))[0];

  return (
    <Panel title="Okul" flush>
      <div className="divide-y divide-[var(--line)]">
        <LinkRow href="/dashboard/settings/import" icon="download" label="Excel ile aktar" status="Öğrenci, veli ve ödemeleri toplu al ya da indir" />
        <LinkRow
          href="/dashboard/backups"
          icon="database"
          label="Yedekleme"
          status={health && backupStatus(health.providers.backup === "Disabled", health.lastSuccessfulBackupAt)}
          badge={health && health.level !== "Healthy" && (
            <Badge tone={health.level === "Unhealthy" ? "danger" : "warning"}>{health.level === "Unhealthy" ? "Sorun var" : "Dikkat gerekiyor"}</Badge>
          )}
        />
        <LinkRow
          href="/dashboard/settings/maintenance"
          icon="music"
          label="Enstrüman bakımı"
          status={maintenance && (next ? `Sıradaki: ${next.instrumentName}, ${next.maintenanceType} · ${shortDate(new Date(next.nextReminderAt))}` : "Etkin hatırlatma yok")}
        />
      </div>
    </Panel>
  );
}

function HelpPanel({ isAdmin }: { isAdmin: boolean }) {
  const fromPath = useSearchParams().get("from");
  const { data: awaiting } = useAwaitingMe();
  const newCount = useBugReports(["New"], 1, isAdmin).data?.counts.new ?? 0;

  return (
    <Panel title="Yardım" flush>
      <LinkRow
        href={fromPath ? `${BUG_REPORT_HREF}?from=${encodeURIComponent(fromPath)}` : BUG_REPORT_HREF}
        icon="bug"
        label="Hata bildir"
        status={awaiting?.length ? `${awaiting.length} bildirimin senden yanıt bekliyor` : "Çalışmayan bir şeyi ya da önerini yaz"}
        badge={newCount > 0 && <Badge tone="brand">{newCount} yeni</Badge>}
      />
    </Panel>
  );
}

function shortDate(date: Date) {
  return date.toLocaleDateString("tr-TR", { day: "numeric", month: "short" });
}

function backupStatus(disabled: boolean, lastSuccessAt: string | null) {
  if (disabled) return "Yedekleme kapalı";
  if (!lastSuccessAt) return "Henüz yedek alınmadı";
  const date = new Date(lastSuccessAt);
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const day = date.toDateString() === new Date().toDateString() ? "bugün" : date.toDateString() === yesterday.toDateString() ? "dün" : shortDate(date);
  return `Son yedek ${day} ${date.toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" })}`;
}
