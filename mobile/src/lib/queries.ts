// Mobilin kullandığı API uçları. Tipler web'deki frontend/src/lib/*.ts ile aynı sözleşmeyi taşır;
// hesap (tutar, indirim, dönem durumu) her zaman sunucudadır, burada yalnızca çizilir.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { randomUUID } from 'expo-crypto';
import { useRef } from 'react';

import { api } from './api';

// ---------- Veli ----------

export interface GuardianStudent {
  studentId: string;
  firstName: string;
  lastName: string;
  instrumentName: string | null;
  teacherName: string | null;
}

export type RsvpResponse = 'Unknown' | 'Attending' | 'AttendingLate' | 'NotAttending';
export type LessonStatus = 'Normal' | 'Rescheduled' | 'Cancelled' | 'Completed' | 'Makeup';
export const isCancelled = (status: LessonStatus) => status === 'Cancelled' || status === 'Rescheduled';

export interface GuardianLesson {
  id: string;
  startAt: string;
  endAt: string;
  status: LessonStatus;
  instrumentName: string;
  teacherName: string;
  rsvpResponse: RsvpResponse;
}

export const useGuardianStudents = () =>
  useQuery({ queryKey: ['guardian', 'students'], queryFn: () => api.get<GuardianStudent[]>('/api/guardian/me/students') });

export function useGuardianCalendar(studentId: string | undefined, from: string, to: string) {
  return useQuery({
    queryKey: ['guardian', 'calendar', studentId, from, to],
    queryFn: () =>
      api.get<GuardianLesson[]>(`/api/guardian/me/students/${studentId}/calendar?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`),
    enabled: !!studentId,
    refetchInterval: 30_000,
  });
}

export function useRespondRsvp() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ lessonId, response }: { lessonId: string; response: Exclude<RsvpResponse, 'Unknown'> }) =>
      api.post(`/api/guardian/me/lessons/${lessonId}/rsvp`, { response }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['guardian', 'calendar'] }),
  });
}

export type ReceivableStatus = 'Unpaid' | 'Partial' | 'Paid' | 'Overdue' | 'Cancelled';

export interface GuardianBilling {
  enrollments: {
    enrollmentId: string;
    studentId: string;
    studentName: string;
    instrumentName: string;
    teacherName: string;
    receivables: {
      id: string;
      period: string;
      amount: number;
      currency: string;
      dueDate: string;
      status: ReceivableStatus;
      totalPaid: number;
    }[];
    // Birebir dersin delikli kartı; grup dersinde ve eski sunucuda yok.
    card?: { number: number; filled: number; state: CardState; unpaidAmount: number; currency: string; dueDate: string | null } | null;
  }[];
  makeupCredits: { id: string; studentId: string; earnedReason: string; earnedAt: string; expiresAt: string }[];
  virtualIban: { iban: string; provider: string } | null;
}

export const useGuardianBilling = () =>
  useQuery({ queryKey: ['guardian', 'billing'], queryFn: () => api.get<GuardianBilling>('/api/guardian/me/billing') });

export interface GuardianMessage {
  id: string;
  body: string;
  direction: 'Outbound' | 'Inbound';
  createdAt: string;
  sentAt: string | null;
}

export const useGuardianMessages = () =>
  useQuery({ queryKey: ['guardian', 'messages'], queryFn: () => api.get<GuardianMessage[]>('/api/guardian/me/messages') });

export interface GuardianProgress {
  studentId: string;
  presentCount: number;
  absentCount: number;
  excusedCount: number;
  entries: {
    id: string;
    lessonStartAt: string;
    teacherName: string;
    instrumentName: string;
    practiced: string | null;
    parentComment: string | null;
    homework: string | null;
    nextGoal: string | null;
    pieceTitle: string | null;
    pieceComposer: string | null;
  }[];
}

export const useGuardianProgress = (studentId: string | undefined) =>
  useQuery({
    queryKey: ['guardian', 'progress', studentId],
    queryFn: () => api.get<GuardianProgress>(`/api/guardian/me/students/${studentId}/progress`),
    enabled: !!studentId,
  });

// ---------- Personel: takvim ve yoklama ----------

export type AttendanceStatus = 'Present' | 'Absent' | 'Excused';
export const ATTENDANCE_LABELS: Record<AttendanceStatus, string> = { Present: 'Geldi', Absent: 'Gelmedi', Excused: 'Mazeretli' };

// Sunucudaki Lesson.AttendanceOpensBeforeStart ile aynı: yoklama dersten en fazla 15 dk önce açılır.
export const isAttendanceOpen = (startAt: string, now = new Date()) => new Date(startAt).getTime() - 15 * 60_000 <= now.getTime();

export interface CalendarLesson {
  id: string;
  startAt: string;
  endAt: string;
  status: LessonStatus;
  studentId: string;
  studentName: string;
  teacherId: string;
  teacherName: string;
  instrumentName: string;
  rsvpResponse?: RsvpResponse | null;
  attendanceStatus?: AttendanceStatus | null;
  hasNote?: boolean;
  lessonGroupName?: string | null;
}

export function useCalendar(from: string, to: string) {
  return useQuery({
    queryKey: ['calendar', from, to],
    queryFn: () => api.get<CalendarLesson[]>(`/api/calendar?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`),
    refetchInterval: 30_000,
  });
}

export const useLesson = (lessonId: string | undefined) =>
  useQuery({
    queryKey: ['calendar', 'lesson', lessonId],
    queryFn: () => api.get<CalendarLesson>(`/api/lessons/${lessonId}`),
    enabled: !!lessonId,
  });

export function useMarkAttendance(lessonId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { status: AttendanceStatus; note?: string }) => api.post(`/api/lessons/${lessonId}/attendance`, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['calendar'] });
      queryClient.invalidateQueries({ queryKey: ['staff-notifications'] });
      queryClient.invalidateQueries({ queryKey: ['attendance-cards'] });
    },
  });
}

// Ders derecesi (web'deki LESSON_RATINGS ile aynı, frontend/src/components/quick-note-bar.tsx):
// gelişim çizgisini İyi/Çok iyi yükseltir, Standart düz bırakır, Eksik/Zayıf indirir (AS).
export const LESSON_RATINGS = [
  { value: 1, label: 'Zayıf', glyph: '▼▼', tone: 'down' },
  { value: 2, label: 'Eksik', glyph: '▼', tone: 'down' },
  { value: 3, label: 'Standart', glyph: '▬', tone: 'flat' },
  { value: 4, label: 'İyi', glyph: '▲', tone: 'up' },
  { value: 5, label: 'Çok iyi', glyph: '▲▲', tone: 'up' },
] as const;

// Mobilde öğretmen bir şey seçmezse beklenen seviye (Standart) gider; çizgi yerinde kalır.
export const DEFAULT_LESSON_RATING = 3;

// Ders notu: web'de yoklamayla birlikte açılan not (teacher-today-lessons.tsx handleSave) ile aynı uç.
// Derece yalnızca bir notla birlikte kaydedilir; metinsiz not açılmaz.
export function useCreateLessonNote(lessonId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { note: string; rating?: number }) => api.post(`/api/lessons/${lessonId}/notes`, body),
    onSuccess: () => {
      // Ders ekranı da ['calendar', 'lesson', id] altında; hasNote tazelenir.
      queryClient.invalidateQueries({ queryKey: ['calendar'] });
    },
  });
}

// ---------- Personel: ekran içi bildirimler ----------

export interface StaffNotification {
  id: string;
  type: string;
  title: string;
  body: string;
  referenceType: string;
  referenceId: string;
  readAt: string | null;
  createdAt: string;
}

export const useStaffNotifications = () =>
  useQuery({
    queryKey: ['staff-notifications'],
    queryFn: () => api.get<{ items: StaffNotification[]; unreadCount: number }>('/api/me/notifications'),
    refetchInterval: 30_000,
  });

export function useMarkNotificationRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post(`/api/me/notifications/${id}/read`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['staff-notifications'] }),
  });
}

export function useMarkAllNotificationsRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.post('/api/me/notifications/read-all'),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['staff-notifications'] }),
  });
}

// ---------- Yönetici: öğrenciler ----------

export interface StudentOverview {
  student: { id: string; firstName: string; lastName: string; birthDate: string; status: 'Active' | 'Inactive'; siblingDiscount: boolean };
  instruments: { instrumentId: string; instrumentName: string }[];
  enrolledSince: string | null;
  recentAttendance: { weekStart: string; presentCount: number; absentCount: number; excusedCount: number; notMarkedCount: number }[];
}

export const useStudentOverviews = () =>
  useQuery({ queryKey: ['student-overviews'], queryFn: () => api.get<StudentOverview[]>('/api/students/overview') });

export interface StudentGuardianLink {
  id: string;
  firstName: string;
  lastName: string;
  phoneNumber: string;
  relationship: string | null;
  isPrimary: boolean;
}

export const useStudentGuardians = (studentId: string | undefined) =>
  useQuery({
    queryKey: ['student-guardians', studentId],
    queryFn: () => api.get<StudentGuardianLink[]>(`/api/students/${studentId}/guardians`),
    enabled: !!studentId,
  });

// ---------- Yönetici: Aidatlar (delikli kart, docs/10-decisions.md AD/AD18) ----------

export type CardState = 'NotStarted' | 'InProgress' | 'LastLesson' | 'AwaitingPayment' | 'NextPrepaid' | 'Unpaid';

export interface CardLesson {
  lessonId: string | null;
  entryId: string | null;
  startAt: string;
  date: string;
  status: AttendanceStatus;
}

export interface CardCycle {
  number: number;
  filled: CardLesson[];
  misses: CardLesson[];
  receivable: {
    id: string;
    status: ReceivableStatus;
    amount: number;
    paid: number;
    currency: string;
    dueDate: string;
    accruedOn: string | null;
    paidOn: string | null;
    period: string;
  } | null;
}

export interface AttendanceCard {
  enrollmentId: string;
  studentId: string;
  studentName: string;
  teacherName: string;
  instrumentName: string;
  currentCycle: number;
  filledInCurrent: number;
  state: CardState;
  unpaidAmount: number;
  currency: string;
  lastLessonDate: string | null;
  cycles: CardCycle[];
}

export const useAttendanceCards = () =>
  useQuery({
    queryKey: ['attendance-cards'],
    queryFn: () => api.get<{ cards: AttendanceCard[]; entriesFrom: string; cycleBillingStartsOn: string | null }>('/api/attendance/cards'),
  });

// Web'deki kart durum dili ile aynı dört kelime (CLAUDE.md "Aidat ekranı").
export type CardStatus = 'owed' | 'soon' | 'ok' | 'new';
export const CARD_STATUS_LABEL: Record<CardStatus, string> = { owed: 'Ödenmedi', soon: 'Yaklaşıyor', ok: 'Tamam', new: 'Başlamadı' };

export function cardStatus(card: Pick<AttendanceCard, 'state'>): CardStatus {
  switch (card.state) {
    case 'Unpaid':
      return 'owed';
    case 'LastLesson':
    case 'AwaitingPayment':
      return 'soon';
    case 'InProgress':
    case 'NextPrepaid':
      return 'ok';
    default:
      return 'new';
  }
}

export const unpaidCycles = (card: AttendanceCard) =>
  card.cycles.filter((cycle) => cycle.receivable?.accruedOn && !['Paid', 'Cancelled'].includes(cycle.receivable.status));

// Web'deki collectTarget ile aynı: borç varsa ödenmemiş başlamış dönemler, yoksa sıradaki dönem peşin.
// Tahsilat dönemin gerçek aidatıyla yapılır (aylık aidatın karşıladığı dönemde o ay, AD14).
export function collectPeriods(card: AttendanceCard, cycleKey: (n: number) => string): string[] {
  const unpaid = unpaidCycles(card);
  const nextCycle = card.cycles.find((cycle) => cycle.number === card.currentCycle + 1);
  const nextPeriod =
    nextCycle?.receivable && nextCycle.receivable.status !== 'Cancelled' ? nextCycle.receivable.period : cycleKey(card.currentCycle + 1);
  return unpaid.length && card.state !== 'AwaitingPayment' ? unpaid.map((cycle) => cycle.receivable!.period) : [nextPeriod];
}

export interface CollectionQuote {
  enrollmentId: string;
  studentName: string;
  currency: string;
  defaults: { sibling: boolean; multiCourse: boolean; manualPercent: number | null };
  rows: { period: string; due: number; blockedReason: string | null }[];
  total: number;
  blockers: string[];
}

// Sade ödeme penceresinin önizlemesi (QuickCollect ile aynı: peşin indirimi kapalı).
export function useCollectionPreview(enrollmentId: string | undefined, periods: string[]) {
  const params = new URLSearchParams();
  [...periods].sort().forEach((period) => params.append('periods', period));
  params.set('prepay', 'false');
  return useQuery({
    queryKey: ['collection-preview', enrollmentId, params.toString()],
    queryFn: () => api.get<CollectionQuote>(`/api/enrollments/${enrollmentId}/collection-preview?${params.toString()}`),
    enabled: !!enrollmentId && periods.length > 0,
  });
}

// Arayüzün tek tahsilat yolu: POST /api/enrollments/{id}/collections (CLAUDE.md). Aynı içerikli
// tekrar denemede aynı Idempotency-Key gider; ağ kesilip yeniden basılsa da ikinci ödeme yazılmaz.
export function useCollect() {
  const queryClient = useQueryClient();
  const attempts = useRef(new Map<string, string>());
  return useMutation({
    mutationFn: ({ enrollmentId, ...body }: {
      enrollmentId: string;
      periods: string[];
      discounts: { sibling: boolean; multiCourse: boolean; prepay: boolean; manualPercent: number | null };
      paymentDate: string;
      method: 'Cash';
      expectedTotal: number;
      partialAmount?: number;
      agreedTotal?: number;
    }) => {
      const fingerprint = JSON.stringify({ enrollmentId, ...body });
      const key = attempts.current.get(fingerprint) ?? randomUUID();
      attempts.current.set(fingerprint, key);
      return api
        .post<{ total: number; currency: string }>(`/api/enrollments/${enrollmentId}/collections`, body, { 'Idempotency-Key': key })
        .then((result) => {
          attempts.current.delete(fingerprint);
          return result;
        });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['attendance-cards'] });
      queryClient.invalidateQueries({ queryKey: ['collection-preview'] });
    },
  });
}

export interface StudentLessonSeries {
  id: string;
  teacherName: string;
  instrumentName: string;
  dayOfWeek: string;
  startTime: string;
  durationMinutes: number;
  status: 'Active' | 'Ended';
}

export const DAY_NAMES_TR: Record<string, string> = {
  Monday: 'Pazartesi',
  Tuesday: 'Salı',
  Wednesday: 'Çarşamba',
  Thursday: 'Perşembe',
  Friday: 'Cuma',
  Saturday: 'Cumartesi',
  Sunday: 'Pazar',
};

export const useStudentLessonSeries = (studentId: string | undefined) =>
  useQuery({
    queryKey: ['student-lesson-series', studentId],
    queryFn: () => api.get<StudentLessonSeries[]>(`/api/students/${studentId}/lesson-series`),
    enabled: !!studentId,
  });
