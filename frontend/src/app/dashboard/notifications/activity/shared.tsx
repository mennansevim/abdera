"use client";

import type { ReactNode } from "react";
import type { Tone } from "@/components/ui";
import type { NotificationJob, NotificationJobType, NotificationListView } from "@/lib/messaging";

// Gönderim kayıtlarının ortak dili (docs/10-decisions.md AP, AQ): durum, olay anı, gecikme kuralı
// ve etiketler tek yerde. Gecikme kuralı sunucudaki Notifications.IsOverdue ile aynı kalmalı.

export const TYPE_LABELS: Record<NotificationJobType, string> = {
  LessonReminder: "Ders hatırlatması",
  LessonReminderSameDay: "Ders günü hatırlatması",
  LessonRescheduled: "Ders saati değişti",
  MakeupApproved: "Telafi onaylandı",
  PaymentReminder: "Aidat hatırlatması",
  Birthday: "Doğum günü",
  PackageEnding: "Paket bitiyor",
  InstrumentMaintenance: "Enstrüman bakımı",
  LessonScheduleChanged: "Ders programı değişti",
  TeacherRsvpAlert: "Öğretmene veli yanıtı",
  StaffLessonChange: "Personele ders değişikliği",
  StaffAttendanceCheck: "Personele yoklama sorusu",
};

export const TYPE_SHORT: Record<NotificationJobType, string> = {
  LessonReminder: "Hatırlatma",
  LessonReminderSameDay: "Ders günü",
  LessonRescheduled: "Saat değişti",
  MakeupApproved: "Telafi",
  PaymentReminder: "Aidat",
  Birthday: "Doğum günü",
  PackageEnding: "Paket",
  InstrumentMaintenance: "Bakım",
  LessonScheduleChanged: "Program",
  TeacherRsvpAlert: "Veli yanıtı",
  StaffLessonChange: "Ders değişikliği",
  StaffAttendanceCheck: "Yoklama",
};

// İş tipinden giden WhatsApp şablonu - NotificationMessageBuilder'daki eşleşmenin aynısı.
// Doğum günü / paket bitiyor henüz üretilmiyor, şablonları yok.
export const TYPE_TEMPLATE: Partial<Record<NotificationJobType, string>> = {
  LessonReminder: "lesson_reminder_rsvp",
  LessonReminderSameDay: "lesson_reminder_rsvp",
  LessonRescheduled: "lesson_rescheduled",
  LessonScheduleChanged: "lesson_rescheduled",
  MakeupApproved: "makeup_approved",
  PaymentReminder: "payment_reminder",
  InstrumentMaintenance: "instrument_maintenance_reminder",
  TeacherRsvpAlert: "teacher_rsvp_alert",
  StaffLessonChange: "staff_lesson_change",
  StaffAttendanceCheck: "staff_attendance_check",
};

// Sunucudaki Notifications.IsOverdue ile aynı: bekleyen satır ancak vakti bundan fazla geçmiş VE
// o süredir dokunulmamışsa takılmıştır ("Yeniden dene" UpdatedAt'i yeniler, planı değil).
const OVERDUE_GRACE_MS = 15 * 60 * 1000;

export function isOverdue(job: NotificationJob) {
  const cutoff = Date.now() - OVERDUE_GRACE_MS;
  return job.status === "Pending" && Date.parse(job.scheduledAt) < cutoff && (!job.updatedAt || Date.parse(job.updatedAt) < cutoff);
}

// Satırın bu görünümdeki zamanı: gönderilende gönderim anı, sıradakide planlanan an, başarısız
// ve iptalde son durum değişikliği. Gecikmiş bekleyen planlandığı anla görünür.
export function eventTime(job: NotificationJob, view: NotificationListView) {
  if (view === "Upcoming" || isOverdue(job)) return job.scheduledAt;
  return job.sentAt ?? job.updatedAt ?? job.scheduledAt;
}

const DELIVERY_LABELS: Record<string, string> = {
  sent: "Gönderildi",
  delivered: "Teslim edildi",
  read: "Okundu",
  failed: "Teslim edilemedi",
};

// Tek durum dili: kanban sütunları, rozetler ve tikler bunu kullanır.
export type StatusKey = "queued" | "overdue" | "sending" | "sent" | "delivered" | "read" | "failed" | "cancelled";

export function statusKey(job: NotificationJob): StatusKey {
  if (job.deliveryStatus === "failed" || job.status === "Failed") return "failed";
  switch (job.status) {
    case "Sent":
      return job.deliveryStatus === "read" ? "read" : job.deliveryStatus === "delivered" ? "delivered" : "sent";
    case "Processing":
      return "sending";
    case "Cancelled":
      return "cancelled";
    default:
      return isOverdue(job) ? "overdue" : "queued";
  }
}

export const STATUS_META: Record<StatusKey, { label: string; tone: Tone }> = {
  queued: { label: "Sırada", tone: "brand" },
  overdue: { label: "Gecikti", tone: "danger" },
  sending: { label: "Gönderiliyor", tone: "warning" },
  sent: { label: "Gönderildi", tone: "success" },
  delivered: { label: "Teslim edildi", tone: "success" },
  read: { label: "Okundu", tone: "success" },
  failed: { label: "Başarısız", tone: "danger" },
  cancelled: { label: "İptal", tone: "muted" },
};

export function status(job: NotificationJob): { label: string; tone: Tone } {
  if (job.deliveryStatus === "failed") return { label: DELIVERY_LABELS.failed, tone: "danger" };
  return STATUS_META[statusKey(job)];
}

export const STATUS_COLOR: Record<Tone, string> = {
  brand: "var(--brand)",
  success: "var(--success)",
  danger: "var(--danger)",
  warning: "var(--warning)",
  muted: "var(--muted)",
};

// Alıcı: veliye gidende veli adı, personele gidende öğretmen/yönetici adı, ikisi de yoksa numara.
export function recipient(job: NotificationJob) {
  return job.guardianName ?? job.recipientName ?? job.recipientPhoneNumber;
}

// Mesajın neyle ilgili olduğu: öğrenci + ders türü (ya da Aidat), varsa ders değişikliğinin özeti.
export function context(job: NotificationJob) {
  const parts = [job.summary, job.studentName, job.lessonType ?? (job.referenceType === "receivable" ? "Aidat" : null)];
  return parts.filter(Boolean).join(" · ");
}

export function errorText(job: NotificationJob) {
  return job.lastError ?? job.deliveryError ?? null;
}

export function formatTime(iso: string) {
  return new Date(iso).toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });
}

export function formatDate(iso: string) {
  const date = new Date(iso);
  return date.toLocaleDateString("tr-TR", { day: "numeric", month: "long", ...(date.getFullYear() !== new Date().getFullYear() && { year: "numeric" }) });
}

export function formatDateTime(iso: string) {
  return `${formatDate(iso)} ${formatTime(iso)}`;
}

// Sorunlu satırın ortak eylemleri: hatanın tamamı (dokununca açılır) ve "Yeniden dene".
export function ErrorLine({ job }: { job: NotificationJob }) {
  const error = errorText(job);
  if (!error) return null;
  return (
    <details className="group text-meta text-[var(--danger-strong)]">
      <summary className="line-clamp-1 cursor-pointer break-words group-open:line-clamp-none">{error}</summary>
    </details>
  );
}

export function RetryButton({ job, onRetry, retrying, className = "" }: { job: NotificationJob; onRetry: (jobId: string) => void; retrying: boolean; className?: string }) {
  if (job.status !== "Failed") return null;
  return (
    <button type="button" onClick={() => onRetry(job.id)} disabled={retrying} className={`btn btn-quiet min-h-8 px-2 text-xs text-[var(--brand)] pointer-coarse:min-h-11 ${className}`}>
      Yeniden dene
    </button>
  );
}

// Mesajın türü, şablonu varsa şablon penceresini açan bir düğme olarak.
export function TypeLink({ job, onOpenTemplate, children, className = "" }: { job: NotificationJob; onOpenTemplate: (templateName: string) => void; children?: ReactNode; className?: string }) {
  const template = TYPE_TEMPLATE[job.type];
  const label = children ?? TYPE_LABELS[job.type] ?? job.type;
  if (!template) return <span className={className}>{label}</span>;
  return (
    <button type="button" onClick={() => onOpenTemplate(template)} title="Şablonu gör" className={`text-left underline decoration-[var(--line)] decoration-dotted underline-offset-4 hover:decoration-[var(--brand)] ${className}`}>
      {label}
    </button>
  );
}

// Sayfa içi sayımlar ("bu sayfada") yalnızca yüklü 50 satırı anlatır; toplamlar özetten gelir.
export function countBy<T extends string>(jobs: NotificationJob[], key: (job: NotificationJob) => T) {
  const counts = new Map<T, number>();
  for (const job of jobs) counts.set(key(job), (counts.get(key(job)) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]);
}
