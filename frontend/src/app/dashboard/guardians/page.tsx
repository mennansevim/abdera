"use client";

import { useMemo, useState } from "react";
import { Icon } from "@/components/icons";
import {
  AdminGate, Badge, EmptyState, Modal, PageHeader, RowMenu, RowMenuItem, SearchInput, Segmented, StatStrip, type Tone,
} from "@/components/ui";
import { ApiError } from "@/lib/api";
import {
  GUARDIAN_ACCESS_STATUS_LABEL,
  GUARDIAN_PASSWORD_STATE_LABEL,
  formatDateTimeTr,
  guardianCredentialMessage,
  localPhone,
  relativeTimeTr,
  useGuardianLogins,
  useResetGuardianPassword,
  useRevealGuardianPassword,
  whatsAppChatUrl,
  type GuardianAccessStatus,
  type GuardianLogin,
  type GuardianPasswordState,
} from "@/lib/people";
import { useSessionState } from "@/lib/use-session-state";

// docs/10-decisions.md AA: veli giriş bilgilerini okul yönetir. Kullanıcı adı velinin telefonu,
// şifreyi okul verir (rastgele 6 hane) ve gerektiğinde tekrar görür. İşletme WhatsApp hesabı
// şifre içeren mesaj gönderemediği için (R2) hazır metni yönetici kopyalayıp kendisi iletir.
// AV: aynı ekran velinin portalı/uygulamayı kullanıp kullanmadığını da gösterir - ilk giriş
// veliyi Aktif yapar, 30 gün görünmeyen veli "30+ gündür girmedi"ye düşer (hesap sunucuda).
// AX: şifresi olmayan veli yalnızca WhatsApp koduyla girer; okul isterse ona şifre verir.
export default function GuardianLoginsPage() {
  return <AdminGate><GuardianLoginsContent /></AdminGate>;
}

const PASSWORD_TONE: Record<GuardianPasswordState, Tone> = {
  Default: "warning",
  Issued: "brand",
  GuardianSet: "success",
  Legacy: "warning",
};

const ACCESS_TONE: Record<GuardianAccessStatus, Tone> = {
  Active: "success",
  Dormant: "muted",
  NeverLoggedIn: "warning",
};

// Liste sırası "Son görülme"de: önce aktifler (en yeni üstte), sonra uzun süredir girmeyenler,
// en sonda hiç girmeyenler - yöneticinin takip etmesi gerekenler bir arada kalsın.
const ACCESS_ORDER: Record<GuardianAccessStatus, number> = { Active: 0, Dormant: 1, NeverLoggedIn: 2 };

type PasswordFilter = "all" | "none" | "school" | "guardian";
type AccessFilter = "all" | GuardianAccessStatus;
type Sort = "seen" | "name";

type Credential = { guardianId: string; password: string | null; note?: string };

// Okulun verdiği ya da velinin belirlediği geçerli bir şifre var mı (sunucudaki HasUsablePassword).
const hasPassword = (row: GuardianLogin) => row.passwordState === "Issued" || row.passwordState === "GuardianSet";
const fullName = (row: GuardianLogin) => `${row.firstName} ${row.lastName}`;

function GuardianLoginsContent() {
  const { data, isLoading, isError, isFetching, refetch } = useGuardianLogins();
  const reveal = useRevealGuardianPassword();
  const reset = useResetGuardianPassword();
  const [search, setSearch] = useSessionState("abdera:guardian-logins:search", "");
  const [passwordFilter, setPasswordFilter] = useSessionState<PasswordFilter>("abdera:guardian-logins:filter", "all");
  const [accessFilter, setAccessFilter] = useSessionState<AccessFilter>("abdera:guardian-logins:access", "all");
  const [sort, setSort] = useSessionState<Sort>("abdera:guardian-logins:sort", "seen");
  const [credential, setCredential] = useState<Credential | null>(null);
  const [confirmReset, setConfirmReset] = useState<GuardianLogin | null>(null);
  const [error, setError] = useState<string | null>(null);

  const all = useMemo(() => data ?? [], [data]);
  const counts = useMemo(() => {
    const result: Record<GuardianAccessStatus, number> = { Active: 0, Dormant: 0, NeverLoggedIn: 0 };
    for (const row of all) result[row.accessStatus]++;
    return result;
  }, [all]);

  const rows = useMemo(() => {
    const query = search.trim().toLocaleLowerCase("tr-TR");
    const digits = query.replace(/\D/g, "");
    const filtered = all.filter((row) => {
      if (accessFilter !== "all" && row.accessStatus !== accessFilter) return false;
      if (passwordFilter === "guardian" && row.passwordState !== "GuardianSet") return false;
      if (passwordFilter === "school" && row.passwordState !== "Issued") return false;
      if (passwordFilter === "none" && hasPassword(row)) return false;
      if (!query) return true;
      const haystack = [fullName(row), ...row.studentNames].join(" ").toLocaleLowerCase("tr-TR");
      return haystack.includes(query) || (digits.length >= 3 && localPhone(row.phoneNumber).includes(digits));
    });
    const byName = (a: GuardianLogin, b: GuardianLogin) => fullName(a).localeCompare(fullName(b), "tr-TR");
    return filtered.sort(sort === "name" ? byName : (a, b) =>
      ACCESS_ORDER[a.accessStatus] - ACCESS_ORDER[b.accessStatus]
      || (b.lastSeenAt ?? "").localeCompare(a.lastSeenAt ?? "")
      || byName(a, b));
  }, [all, accessFilter, passwordFilter, search, sort]);

  async function show(row: GuardianLogin) {
    setError(null);
    try {
      const result = await reveal.mutateAsync(row.id);
      setCredential({
        guardianId: row.id,
        password: result.password,
        note: result.password ? undefined : result.passwordState === "GuardianSet"
          ? "Veli kendi şifresini belirlemiş, okul bu şifreyi göremez. Unuttuysa yeni şifre ver."
          : "Bu şifre görüntülenemiyor. Veliye yeni şifre ver.",
      });
    } catch (err) {
      setError(err instanceof ApiError ? (err.detail ?? err.title) : "Şifre gösterilemedi.");
    }
  }

  async function issue(row: GuardianLogin) {
    setError(null);
    try {
      const result = await reset.mutateAsync(row.id);
      // Sunucunun mesajı karşılama mesajının gidip gitmediğini de söyler (R2).
      setCredential({ guardianId: row.id, password: result.password, note: hasPassword(row) ? "Yeni şifre verildi. Eski şifre artık geçmez." : result.message });
    } catch (err) {
      setError(err instanceof ApiError ? (err.detail ?? err.title) : "Şifre verilemedi.");
    } finally {
      setConfirmReset(null);
    }
  }

  const total = all.length;
  const toggleAccess = (value: AccessFilter) => setAccessFilter(accessFilter === value ? "all" : value);
  const filtersOn = accessFilter !== "all" || passwordFilter !== "all" || search.trim() !== "";

  return (
    <div className="space-y-3">
      <PageHeader
        title="Veli girişleri"
        description="Hangi veli portalı ve uygulamayı kullanıyor, kim hiç girmedi. Veli telefonuyla girer: okulun verdiği şifreyle ya da WhatsApp'tan aldığı kodla."
        actions={<SearchInput value={search} onChange={setSearch} label="Veli ara" placeholder="Veli, öğrenci ya da telefon…" />}
      />

      <StatStrip
        label="Veli kullanım özeti"
        items={[
          { key: "all", label: "Toplam veli", value: total, loading: isLoading, active: accessFilter === "all", onClick: () => setAccessFilter("all"),
            hint: total ? `%${Math.round((counts.Active / total) * 100)} aktif kullanıyor` : undefined },
          { key: "Active", label: "Aktif", value: counts.Active, tone: "success", loading: isLoading, active: accessFilter === "Active",
            onClick: () => toggleAccess("Active"), hint: "Son 30 günde girdi" },
          { key: "NeverLoggedIn", label: "Hiç girmedi", value: counts.NeverLoggedIn, tone: counts.NeverLoggedIn ? "warning" : undefined, loading: isLoading,
            active: accessFilter === "NeverLoggedIn", onClick: () => toggleAccess("NeverLoggedIn"), hint: "Giriş bilgilerini ilet" },
          { key: "Dormant", label: "30+ gündür girmedi", value: counts.Dormant, tone: "muted", loading: isLoading,
            active: accessFilter === "Dormant", onClick: () => toggleAccess("Dormant"), hint: "Hatırlatmak isteyebilirsin" },
        ]}
      />

      {error && <p role="alert" className="rounded-xl border border-[color:var(--danger)]/30 bg-[var(--danger-soft)] px-3 py-2 text-sm font-semibold text-[var(--danger-strong)]">{error}</p>}

      <div className="app-card relative overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 border-b border-[var(--line)] px-3 py-2">
          <p className="text-meta mr-auto">
            <strong className="text-[var(--foreground)]">{rows.length}</strong> / {total} veli
            {filtersOn && (
              <button type="button" onClick={() => { setAccessFilter("all"); setPasswordFilter("all"); setSearch(""); }}
                className="ml-2 font-semibold text-[var(--brand-strong)] underline-offset-2 hover:underline">
                Filtreleri temizle
              </button>
            )}
          </p>
          <Segmented
            label="Şifre durumuna göre filtrele"
            options={[{ value: "all", label: "Tüm şifreler" }, { value: "none", label: "Şifresi yok" }, { value: "school", label: "Okulun şifresi" }, { value: "guardian", label: "Veli değiştirdi" }]}
            value={passwordFilter}
            onChange={(value) => setPasswordFilter(value as PasswordFilter)}
          />
          <Segmented
            label="Sırala"
            options={[{ value: "seen", label: "Son görülme", icon: "clock" }, { value: "name", label: "Ada göre" }]}
            value={sort}
            onChange={(value) => setSort(value as Sort)}
          />
        </div>

        {isLoading && <div className="space-y-2 p-3">{Array.from({ length: 6 }, (_, index) => <div key={index} className="skeleton h-12 rounded-lg" />)}</div>}
        {!isLoading && isError && (
          <div className="grid min-h-48 place-items-center p-6 text-center"><div>
            <p className="text-sm font-bold">Veliler yüklenemedi</p>
            <button type="button" onClick={() => void refetch()} disabled={isFetching} className="btn btn-quiet mt-3 disabled:opacity-50">{isFetching ? "Yükleniyor…" : "Tekrar dene"}</button>
          </div></div>
        )}
        {!isLoading && !isError && rows.length === 0 && <EmptyState icon="students" title={total ? "Bu filtreyle eşleşen veli yok." : "Henüz veli yok."} />}

        {!isLoading && !isError && rows.length > 0 && (
          <>
            <div aria-hidden className={`${GRID} text-micro hidden border-b border-[var(--line)] bg-[var(--surface-muted)]/50 px-3 py-1.5 text-[var(--muted)] xl:grid`}>
              <span>Veli</span><span>Telefon</span><span>Kullanım</span><span>Şifre</span><span className="text-right">İşlem</span>
            </div>
            <ul className="divide-y divide-[var(--line)]">
              {rows.map((row) => (
                <GuardianRow
                  key={row.id}
                  row={row}
                  busy={reveal.isPending || reset.isPending}
                  credential={credential?.guardianId === row.id ? credential : null}
                  onShow={() => void show(row)}
                  onReset={() => setConfirmReset(row)}
                  onCloseCredential={() => setCredential(null)}
                />
              ))}
            </ul>
          </>
        )}
      </div>

      <Modal
        open={confirmReset !== null}
        title={confirmReset && !hasPassword(confirmReset) ? "Şifre ver" : "Yeni şifre ver"}
        description={!confirmReset ? undefined : hasPassword(confirmReset)
          ? `${fullName(confirmReset)} için 6 haneli yeni bir şifre üretilecek. Mevcut şifre ve açık oturumlar geçersiz olur.`
          : `${fullName(confirmReset)} için 6 haneli bir şifre üretilecek; sonra giriş bilgilerini WhatsApp'ından gönderebilirsin. Karşılama mesajı daha önce gitmediyse şimdi gider.`}
        onClose={() => setConfirmReset(null)}
        size="sm"
      >
        <div className="flex justify-end gap-2">
          <button type="button" onClick={() => setConfirmReset(null)} className="btn btn-quiet">Vazgeç</button>
          <button type="button" onClick={() => confirmReset && void issue(confirmReset)} disabled={reset.isPending} className="btn btn-primary disabled:opacity-50">
            {reset.isPending ? "Üretiliyor…" : confirmReset && !hasPassword(confirmReset) ? "Şifre ver" : "Yeni şifre ver"}
          </button>
        </div>
      </Modal>
    </div>
  );
}

// Sütunlar yalnızca xl'de: yan menüyle birlikte lg'de sığmıyor, sağdaki düğmeler kesiliyordu. Daha
// darda satır sarılarak akar (ad sütunu ezilmesin).
const GRID = "xl:grid xl:grid-cols-[minmax(10rem,1fr)_7.5rem_10rem_9.5rem_12rem] xl:items-center xl:gap-x-3";

function GuardianRow({ row, busy, credential, onShow, onReset, onCloseCredential }: {
  row: GuardianLogin;
  busy: boolean;
  credential: Credential | null;
  onShow: () => void;
  onReset: () => void;
  onCloseCredential: () => void;
}) {
  const canShow = row.passwordState === "Issued";
  const neverIn = row.accessStatus === "NeverLoggedIn";

  return (
    <li className="px-3 py-2.5">
      <div className={`flex flex-wrap items-center gap-x-3 gap-y-2 ${GRID}`}>
        <div className="flex min-w-0 flex-1 basis-56 items-center gap-2.5">
          <span aria-hidden className={`grid h-9 w-9 shrink-0 place-items-center rounded-full text-xs font-bold ${neverIn ? "bg-[var(--surface-muted)] text-[var(--muted)]" : "bg-[var(--brand-soft)] text-[var(--brand-strong)]"}`}>
            {row.firstName.charAt(0)}{row.lastName.charAt(0)}
          </span>
          <div className="min-w-0">
            <p className="truncate text-sm font-bold">{fullName(row)}</p>
            <p className="text-meta truncate">{row.studentNames.length ? row.studentNames.join(", ") : "Bağlı öğrenci yok"}</p>
          </div>
        </div>
        <span className="font-mono text-sm tabular-nums">{localPhone(row.phoneNumber)}</span>
        <UsageCell row={row} />
        <Badge tone={PASSWORD_TONE[row.passwordState]} className="xl:justify-self-start">{GUARDIAN_PASSWORD_STATE_LABEL[row.passwordState]}</Badge>
        <div className="ml-auto flex items-center gap-1.5 xl:ml-0 xl:justify-end">
          {canShow && (
            <button type="button" onClick={onShow} disabled={busy} className={`btn text-xs disabled:opacity-50 ${neverIn ? "btn-primary" : "btn-quiet"}`}>
              <Icon name={neverIn ? "whatsapp" : "search"} className="h-3.5 w-3.5" /> {neverIn ? "Bilgileri gönder" : "Şifreyi göster"}
            </button>
          )}
          {!canShow && (
            <button type="button" onClick={onReset} disabled={busy} className={`btn text-xs disabled:opacity-50 ${neverIn ? "btn-primary" : "btn-quiet"}`}>
              <Icon name="shield" className="h-3.5 w-3.5" /> {hasPassword(row) ? "Yeni şifre ver" : "Şifre ver"}
            </button>
          )}
          <RowMenu label={`${fullName(row)} için diğer işlemler`}>
            {(close) => (
              <>
                {canShow && <RowMenuItem icon="shield" onClick={() => { close(); onReset(); }}>Yeni şifre ver</RowMenuItem>}
                <RowMenuItem icon="whatsapp" onClick={() => { close(); window.open(whatsAppChatUrl(row.phoneNumber), "_blank", "noreferrer"); }}>
                  WhatsApp&apos;tan yaz
                </RowMenuItem>
              </>
            )}
          </RowMenu>
        </div>
      </div>
      {credential && <CredentialBox row={row} credential={credential} onClose={onCloseCredential} onIssue={onReset} />}
    </li>
  );
}

// Kullanım sütunu: durum rozeti + ne zaman görüldüğü. Tam tarihler üzerine gelince görünür.
function UsageCell({ row }: { row: GuardianLogin }) {
  const detail = [
    row.firstLoginAt && `İlk giriş: ${formatDateTimeTr(row.firstLoginAt)}`,
    row.lastLoginAt && `Son giriş: ${formatDateTimeTr(row.lastLoginAt)}`,
    row.lastSeenAt && `Son görülme: ${formatDateTimeTr(row.lastSeenAt)}`,
  ].filter(Boolean).join("\n");
  const seen = row.lastSeenAt ?? row.lastLoginAt;

  return (
    <div className="min-w-0" title={detail || undefined}>
      <Badge tone={ACCESS_TONE[row.accessStatus]}>
        {row.accessStatus === "Active" && <span aria-hidden className="mr-1 h-1.5 w-1.5 rounded-full bg-current" />}
        {GUARDIAN_ACCESS_STATUS_LABEL[row.accessStatus]}
      </Badge>
      <p className="text-meta mt-0.5 truncate text-[.72rem]">
        {seen ? `${relativeTimeTr(seen)} görüldü` : `Kayıt ${relativeTimeTr(row.createdAt)}`}
      </p>
    </div>
  );
}

function CredentialBox({ row, credential, onClose, onIssue }: {
  row: GuardianLogin;
  credential: Credential;
  onClose: () => void;
  onIssue: () => void;
}) {
  const [copied, setCopied] = useState<string | null>(null);
  const message = credential.password ? guardianCredentialMessage(row.phoneNumber, credential.password, window.location.origin) : null;

  async function copy(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(label);
    } catch {
      setCopied("Kopyalanamadı, metni elle seç.");
    }
  }

  return (
    <div className="mt-2 rounded-xl border border-[var(--line)] bg-[var(--surface-muted)]/60 p-3">
      {credential.password ? (
        <>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <p className="text-meta">Kullanıcı adı <span className="font-mono text-sm font-bold text-[var(--foreground)]">{localPhone(row.phoneNumber)}</span></p>
            <p className="text-meta">Şifre <span className="font-mono text-lg font-bold tracking-wider text-[var(--foreground)]">{credential.password}</span></p>
          </div>
          {credential.note && <p className="text-meta mt-1">{credential.note}</p>}
          <div className="mt-2 flex flex-wrap gap-1.5">
            <a href={`${whatsAppChatUrl(row.phoneNumber)}?text=${encodeURIComponent(message!)}`} target="_blank" rel="noreferrer" className="btn btn-primary text-xs">
              <Icon name="whatsapp" className="h-3.5 w-3.5" /> Kendi WhatsApp&apos;ımdan gönder
            </a>
            <button type="button" onClick={() => void copy(message!, "Giriş bilgileri kopyalandı.")} className="btn btn-quiet text-xs">Giriş bilgilerini kopyala</button>
            <button type="button" onClick={() => void copy(credential.password!, "Şifre kopyalandı.")} className="btn btn-quiet text-xs">Yalnızca şifre</button>
            <button type="button" onClick={onClose} className="btn btn-quiet ml-auto text-xs">Gizle</button>
          </div>
          {copied && <p role="status" className="text-meta mt-1.5 font-semibold text-[var(--success-strong)]">{copied}</p>}
        </>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-meta mr-auto">{credential.note}</p>
          <button type="button" onClick={onIssue} className="btn btn-primary text-xs">Yeni şifre ver</button>
          <button type="button" onClick={onClose} className="btn btn-quiet text-xs">Kapat</button>
        </div>
      )}
    </div>
  );
}
