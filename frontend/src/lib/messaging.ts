// Messaging (WhatsApp bildirim) API'leri - docs/07-api.md. Yalnızca Admin erişebilir
// (docs/04-permissions.md - para/rıza/takvim'e dokunan her şey gibi).
"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";

export type NotificationJobType =
  | "LessonReminder"
  | "LessonReminderSameDay"
  | "LessonRescheduled"
  | "MakeupApproved"
  | "PaymentReminder"
  | "InstrumentMaintenance"
  | "LessonScheduleChanged"
  | "TeacherRsvpAlert"
  | "StaffLessonChange"
  | "StaffAttendanceCheck"
  | "GuardianWelcome";

export type NotificationJobStatus = "Pending" | "Processing" | "Sent" | "Failed" | "Cancelled";

export interface NotificationJob {
  id: string;
  type: NotificationJobType;
  recipientPhoneNumber: string;
  referenceType: string;
  referenceId: string;
  scheduledAt: string;
  status: NotificationJobStatus;
  attemptCount: number;
  lastError: string | null;
  sentAt: string | null;
  guardianName?: string | null;
  studentName?: string | null;
  lessonType?: string | null;
  // Meta'nın webhook'la bildirdiği teslim durumu: sent | delivered | read | failed. "Gönderildi"
  // yalnızca Meta'nın mesajı kabul ettiğini söyler; telefona ulaşıp ulaşmadığını bu alan söyler.
  deliveryStatus?: string | null;
  deliveryError?: string | null;
  deliveryUpdatedAt?: string | null;
  // Son durum değişikliği: başarısız/iptal satırının olay anı (gönderilende sentAt kullanılır).
  updatedAt?: string | null;
  // Personel mesajında alıcının adı (öğretmen/yönetici); veliye gidende guardianName dolar.
  recipientName?: string | null;
  // Personele ders değişikliğinde mesajın ne söylediği: "Ders iptal edildi" gibi.
  summary?: string | null;
}

// ARC-3 (docs/13-audit-fix-prompt.md): liste artık Take(200) ile sessizce kesilmiyor,
// backend { items, totalCount, page, pageSize } zarfı dönüyor.
export interface PagedResponse<T> {
  items: T[];
  totalCount: number;
  page: number;
  pageSize: number;
}

// Ekran içi personel bildirimi (staff_notifications) - WhatsApp job'larından ayrı bir akış:
// bunlar dışarı gönderilmez, oturumdaki kullanıcının kendi zilinde görünür.
// AttendanceMissing: "öğrenci derse geldi mi?" sorusu - referenceId dersin id'si. Okundu
// işaretlemekle kapanmaz, zildeki Geldi/Gelmedi ile yoklama girilince kapanır.
// GuardianRsvp: veli derse gelemeyeceğini ya da gecikeceğini bildirdi - dersin öğretmenine düşer.
export type StaffNotificationType = "LessonMoved" | "LessonCancelled" | "LessonRestored" | "MakeupScheduled" | "StudentDeletionRequested" | "LessonNoteMissing" | "AttendanceMissing" | "GuardianRsvp" | "GuardianLessonRequest";

export type StaffNotification = {
  id: string;
  type: StaffNotificationType;
  title: string;
  body: string;
  referenceType: string;
  referenceId: string;
  readAt: string | null;
  createdAt: string;
};

export type StaffNotificationList = { items: StaffNotification[]; unreadCount: number };

// Bildirim sayfa yenilenmeden de düşmeli (ekrandaki açılır kart bu yoklamayla tetiklenir);
// okul ölçeğinde (6-8 personel) 30 saniyede bir küçük bir istek yeterli - websocket/push
// altyapısı kurmaya değmez (CLAUDE.md: gereksiz bağımlılık ekleme).
export function useStaffNotifications(options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: ["staff-notifications"],
    queryFn: () => api.get<StaffNotificationList>("/api/me/notifications"),
    enabled: options?.enabled ?? true,
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
  });
}

// Bildirimlerim (docs/10-decisions.md AN): personelin hangi bildirimi hangi kanaldan alacağı.
// Zil her zaman açık; tercih WhatsApp ve (ders değişikliğinde) e-postayı yönetir.
export type StaffAlertTopic = "LessonChanges" | "AttendanceMissing" | "GuardianRsvp";

export type TopicPreference = { topic: StaffAlertTopic; whatsApp: boolean; email: boolean; emailAvailable: boolean };

export type NotificationPreferences = { phoneNumber: string | null; phoneEditable: boolean; topics: TopicPreference[] };

export type NotificationPreferencesUpdate = {
  // Yalnızca yönetici gönderir; boş metin numarayı siler, alan yoksa dokunulmaz.
  phoneNumber?: string;
  topics?: { topic: StaffAlertTopic; whatsApp: boolean; email: boolean }[];
};

export function useNotificationPreferences() {
  return useQuery({
    queryKey: ["notification-preferences"],
    queryFn: () => api.get<NotificationPreferences>("/api/me/notification-preferences"),
  });
}

export function useUpdateNotificationPreferences() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: NotificationPreferencesUpdate) => api.put<NotificationPreferences>("/api/me/notification-preferences", body),
    onSuccess: (data) => queryClient.setQueryData(["notification-preferences"], data),
  });
}

export function useMarkStaffNotificationRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (notificationId: string) => api.post(`/api/me/notifications/${notificationId}/read`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["staff-notifications"] }),
  });
}

export function useMarkAllStaffNotificationsRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.post("/api/me/notifications/read-all"),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["staff-notifications"] }),
  });
}

export function useNotifications(status?: NotificationJobStatus, page: number = 1, pageSize: number = 50, options?: { enabled?: boolean }) {
  const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
  if (status) params.set("status", status);
  return useQuery({
    queryKey: ["notifications", status ?? "all", page, pageSize],
    queryFn: () => api.get<PagedResponse<NotificationJob>>(`/api/notifications?${params.toString()}`),
    enabled: options?.enabled ?? true,
  });
}

// Gelen WhatsApp olayları (whatsapp_webhook_events): veliden gelen mesaj + bot cevabının
// neden gitmediği, ve Meta'nın giden mesaj için bildirdiği teslim hatası.
export type WebhookEventStatus = "Received" | "Processed" | "Failed";

export interface WebhookEvent {
  id: string;
  receivedAt: string;
  eventType: string;
  status: WebhookEventStatus;
  processingError: string | null;
  fromPhoneNumber: string | null;
  guardianName: string | null;
  text: string | null;
  deliveryStatus: string | null;
  deliveryError: string | null;
}

export function useWebhookEvents(status?: WebhookEventStatus, page: number = 1, pageSize: number = 50) {
  const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
  if (status) params.set("status", status);
  return useQuery({
    queryKey: ["webhook-events", status ?? "all", page, pageSize],
    queryFn: () => api.get<PagedResponse<WebhookEvent>>(`/api/notifications/webhook-events?${params.toString()}`),
  });
}

// Mesaj Merkezi > Gönderim kayıtları görünümleri (docs/10-decisions.md AP). Recent: gönderilen
// ve başarısızlar, olay anına göre yeniden eskiye. Upcoming: sıradakiler, en yakından uzağa.
// Problems: başarısız + vakti geçtiği halde gönderilmemiş. Anahtar ["notifications", ...] ile
// başlar ki yeniden deneme hepsini (özet dahil) tazelesin.
export type NotificationListView = "Recent" | "Upcoming" | "Problems" | "Cancelled";

export function useNotificationList(view: NotificationListView, page: number, pageSize: number = 50) {
  const params = new URLSearchParams({ view, page: String(page), pageSize: String(pageSize) });
  return useQuery({
    queryKey: ["notifications", "view", view, page, pageSize],
    queryFn: () => api.get<PagedResponse<NotificationJob>>(`/api/notifications?${params.toString()}`),
  });
}

export interface NotificationSummary {
  recentCount: number;
  upcomingCount: number;
  problemCount: number;
  cancelledCount: number;
  failedCount: number;
  overdueCount: number;
  sentLast7Days: number;
  upcomingNext7Days: number;
  nextUpcomingAt: string | null;
  lastUpcomingAt: string | null;
  lessonReminderMinutesBefore: number;
  lessonRemindersEnabled: boolean;
  beforeLessonReminderEnabled: boolean;
  sameDayReminderEnabled: boolean;
  sameDayReminderTime: string;
  weekendReminderTime: string;
  // Derslerin kaç ay ileriye kadar üretildiği (Scheduling:HorizonMonths) - bekleyen listesinin
  // neden uzun olduğunu anlatırken kullanılır.
  lessonHorizonMonths: number;
}

export function useNotificationSummary() {
  return useQuery({
    queryKey: ["notifications", "summary"],
    queryFn: () => api.get<NotificationSummary>("/api/notifications/summary"),
  });
}

export function useRetryNotification() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (jobId: string) => api.post<NotificationJob>(`/api/notifications/${jobId}/retry`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["notifications"] }),
  });
}

export interface NotificationAutomationSettings {
  lessonReminderMinutesBefore: 60 | 120 | 180 | 240;
  isEnabled: boolean;
  allowAttendingLateResponse: boolean;
  // İki hatırlatma ayrı ayrı açılır (docs/10-decisions.md BA). Saat "HH:mm:ss" gelir;
  // sameDayReminderTime hafta içi, weekendReminderTime cumartesi-pazar derslerinin saati.
  beforeLessonReminderEnabled: boolean;
  sameDayReminderEnabled: boolean;
  sameDayReminderTime: string;
  weekendReminderTime: string;
  updatedAt: string;
}

export function useAutomationSettings() {
  return useQuery({
    queryKey: ["notification-automation-settings"],
    queryFn: () => api.get<NotificationAutomationSettings>("/api/notification-automation-settings"),
  });
}

export function useUpdateAutomationSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: Omit<NotificationAutomationSettings, "updatedAt" | "lessonReminderMinutesBefore"> & { lessonReminderMinutesBefore: number }) =>
      api.put<NotificationAutomationSettings>("/api/notification-automation-settings", body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["notification-automation-settings"] });
      // Bekleyen hatırlatmalar yeni ayara eşitlendi: sıradaki liste ve özet de değişti.
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
    },
  });
}

// Mesaj Merkezi > Şablonlar (docs/10-decisions.md AO): her WhatsApp şablonunun kime, ne zaman
// gittiği ve alıcının telefonunda nasıl göründüğü. Gövde Meta'da onaylı metindir; {{ad}} yer
// tutucuları variables'taki örnek değerlerle doldurulur.
export type WhatsAppTemplateAudience = "Guardian" | "Teacher" | "Staff";

export interface WhatsAppTemplateVariable {
  name: string;
  label: string;
  sample: string;
}

export interface WhatsAppTemplate {
  name: string;
  title: string;
  audience: WhatsAppTemplateAudience;
  whenSent: string;
  header: string | null;
  body: string | null;
  buttons: string[];
  variables: WhatsAppTemplateVariable[];
}

export interface WhatsAppTemplateCatalog {
  provider: string;
  templates: WhatsAppTemplate[];
  phoneOptions: { label: string; phoneNumber: string }[];
  remainingAttempts: number;
  maxAttempts: number;
  windowMinutes: number;
}

export interface TestMessageResult {
  success: boolean;
  provider: string;
  messageId: string | null;
  error: string | null;
  templateName: string;
  remainingAttempts: number;
}

export function useWhatsAppTemplates() {
  return useQuery({
    queryKey: ["whatsapp-templates"],
    queryFn: () => api.get<WhatsAppTemplateCatalog>("/api/whatsapp/templates"),
  });
}

export function useSendTestMessage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { phoneNumber: string; templateName: string; values: Record<string, string> }) =>
      api.post<TestMessageResult>("/api/whatsapp/test-message", body),
    // Kalan deneme sayısı katalogda; gönderimden sonra tazelenir.
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["whatsapp-templates"] }),
  });
}
