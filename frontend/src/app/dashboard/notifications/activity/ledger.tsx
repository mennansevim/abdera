"use client";

import { useState } from "react";
import type { NotificationJob, NotificationJobType, NotificationListView } from "@/lib/messaging";
import { context, countBy, ErrorLine, eventTime, formatDateTime, recipient, RetryButton, status, STATUS_COLOR, TYPE_SHORT, TypeLink } from "./shared";

type SortKey = "time" | "type" | "recipient" | "status";

// Mesaj Merkezi > Gönderim kayıtları (docs/10-decisions.md AQ - kullanıcının on tasarım
// arasından seçtiği "Defter"): yoğun, çizgili, sıralanabilir bir tablo. Üstte bu sayfadaki
// türlere göre süzgeç çipleri; sütun başlığına dokununca o sütuna göre sıralar. Süzgeç ve
// sıralama yalnızca yüklü sayfayı düzenler, sunucu sırası ve sayfalama değişmez.
// Mono yazı tipi kullanılmaz: Geist Mono alt kümesinde ğ ş İ yok (CLAUDE.md fontlar notu).
// Çağıran görünüm değişince bileşeni `key` ile yeniler: sıralama yönü görünüme göre başlar.
export function MessageLedger({ jobs, view, onRetry, retrying, onOpenTemplate }: {
  jobs: NotificationJob[];
  view: NotificationListView;
  onRetry: (jobId: string) => void;
  retrying: boolean;
  onOpenTemplate: (templateName: string) => void;
}) {
  const [type, setType] = useState<NotificationJobType | null>(null);
  // Sıradakiler en yakından uzağa, geri kalanı en yeniden eskiye - sunucunun sırasıyla aynı.
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "time", desc: view !== "Upcoming" });

  // Başka sayfaya geçince seçili tür o sayfada yoksa süzgeç kendiliğinden "tümü"ne döner.
  const activeType = type && jobs.some((job) => job.type === type) ? type : null;
  const value = (job: NotificationJob): string => ({ time: eventTime(job, view), type: TYPE_SHORT[job.type], recipient: recipient(job), status: status(job).label })[sort.key];
  const rows = jobs.filter((job) => !activeType || job.type === activeType).sort((a, b) => (sort.desc ? -1 : 1) * value(a).localeCompare(value(b), "tr"));

  const header = (key: SortKey, label: string) => (
    <th className="px-2 py-1.5 first:pl-4" aria-sort={sort.key === key ? (sort.desc ? "descending" : "ascending") : undefined}>
      <button type="button" onClick={() => setSort((current) => ({ key, desc: current.key === key ? !current.desc : false }))} className="font-bold uppercase">
        {label}{sort.key === key && (sort.desc ? " ↓" : " ↑")}
      </button>
    </th>
  );

  const chip = (selected: boolean) => `rounded-md px-2 py-0.5 text-xs font-semibold ${selected ? "bg-[var(--foreground)] text-[var(--surface)]" : "bg-[var(--surface-muted)] hover:bg-[var(--line)]"}`;

  return (
    <div>
      <div className="flex flex-wrap gap-1.5 border-b border-[var(--line)] px-4 py-2" role="group" aria-label="Türe göre süz">
        <button type="button" aria-pressed={!activeType} onClick={() => setType(null)} className={chip(!activeType)}>Bu sayfada tümü · {jobs.length}</button>
        {countBy(jobs, (job) => job.type).map(([key, count]) => (
          <button key={key} type="button" aria-pressed={activeType === key} onClick={() => setType(key)} className={chip(activeType === key)}>{TYPE_SHORT[key]} · {count}</button>
        ))}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[44rem] text-[.8rem]">
          <thead className="text-left text-[.66rem] tracking-wide text-[var(--muted)]">
            <tr className="border-b border-[var(--line)]">
              {header("time", "Zaman")}
              {header("type", "Tür")}
              {header("recipient", "Alıcı")}
              <th className="px-2 py-1.5 font-bold uppercase">Konu</th>
              {header("status", "Durum")}
              <th className="px-2 py-1.5"><span className="sr-only">İşlem</span></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((job, index) => {
              const { label, tone } = status(job);
              return (
                <tr key={job.id} className={`border-b border-[var(--line)] align-top ${index % 2 ? "bg-[var(--surface-muted)]/40" : ""}`}>
                  <td className="py-1 pr-2 pl-4 whitespace-nowrap tabular-nums">{formatDateTime(eventTime(job, view))}</td>
                  <td className="px-2 py-1 whitespace-nowrap"><TypeLink job={job} onOpenTemplate={onOpenTemplate}>{TYPE_SHORT[job.type]}</TypeLink></td>
                  <td className="px-2 py-1">{recipient(job)}</td>
                  <td className="px-2 py-1 text-[var(--muted)]">
                    {context(job) || "—"}
                    {view === "Cancelled" && <span className="block">planlanmıştı: {formatDateTime(job.scheduledAt)}</span>}
                    <ErrorLine job={job} />
                  </td>
                  <td className="px-2 py-1 font-bold whitespace-nowrap" style={{ color: STATUS_COLOR[tone] }}>● {label}</td>
                  <td className="px-2 py-1"><RetryButton job={job} onRetry={onRetry} retrying={retrying} className="min-h-6" /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
