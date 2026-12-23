// Veli kendi kendine hizmet uçları - docs/10-decisions.md Karar F reversal. Kapsam bilinçli
// olarak dar: yalnızca kendi öğrencisi/takvimi/RSVP'si ve salt-okunur aidat/mesaj görünümü.
"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import type { AttendanceCard } from "./attendance";
import type { LessonStatus } from "./scheduling";

export interface GuardianStudent {
  studentId: string;
  firstName: string;
  lastName: string;
  instrumentName: string | null;
  teacherName: string | null;
}

export function useGuardianStudents() {
  return useQuery({
    queryKey: ["guardian", "students"],
    queryFn: () => api.get<GuardianStudent[]>("/api/guardian/me/students"),
  });
}

export type GuardianRsvpResponse = "Unknown" | "Attending" | "AttendingLate" | "NotAttending";

export interface GuardianLesson {
  id: string;
  startAt: string;
  endAt: string;
  status: LessonStatus;
  instrumentName: string;
  teacherName: string;
  rsvpResponse: GuardianRsvpResponse;
}

export function useGuardianCalendar(studentId: string | undefined, from: string, to: string) {
  return useQuery({
    queryKey: ["guardian", "calendar", studentId, from, to],
    queryFn: () => api.get<GuardianLesson[]>(
      `/api/guardian/me/students/${studentId}/calendar?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
    ),
    enabled: !!studentId,
    // Aynı ders WhatsApp'tan yanıtlanmışsa açık veli ekranı da otomatik güncellensin.
    refetchInterval: 15_000,
    refetchOnWindowFocus: true,
  });
}

export function useRespondRsvp() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ lessonId, response }: { lessonId: string; response: "Attending" | "AttendingLate" | "NotAttending" }) =>
      api.post<{ lessonId: string; response: GuardianRsvpResponse; respondedAt: string }>(
        `/api/guardian/me/lessons/${lessonId}/rsvp`, { response },
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["guardian", "calendar"] }),
  });
}

export type GuardianReceivableStatus = "Unpaid" | "Partial" | "Paid" | "Overdue" | "Cancelled";

export interface GuardianReceivable {
  id: string;
  period: string;
  amount: number;
  currency: string;
  dueDate: string;
  status: GuardianReceivableStatus;
  totalPaid: number;
  prepayPlanMonths: number | null;
}

export interface GuardianBillingEnrollment {
  enrollmentId: string;
  studentId: string;
  studentName: string;
  instrumentName: string;
  teacherName: string;
  receivables: GuardianReceivable[];
  // Birebir dersin delikli kartı; grup dersinde yok (docs/10-decisions.md BC).
  card?: GuardianCard | null;
}

export interface GuardianCard {
  number: number;
  filled: number;
  state: AttendanceCard["state"];
  unpaidAmount: number;
  currency: string;
  dueDate: string | null;
}

export interface GuardianMakeupCredit {
  id: string;
  studentId: string;
  earnedReason: "GuardianCancelled24H" | "SchoolCancelled" | "Excused";
  earnedAt: string;
  expiresAt: string;
}

export interface GuardianBilling {
  enrollments: GuardianBillingEnrollment[];
  makeupCredits: GuardianMakeupCredit[];
  virtualIban: { iban: string; provider: string } | null;
}

export interface GuardianMessage {
  id: string;
  body: string;
  direction: "Outbound" | "Inbound";
  createdAt: string;
  sentAt: string | null;
}

export function useGuardianBilling() {
  return useQuery({
    queryKey: ["guardian", "billing"],
    queryFn: () => api.get<GuardianBilling>("/api/guardian/me/billing"),
  });
}

export function useGuardianMessages() {
  return useQuery({
    queryKey: ["guardian", "messages"],
    queryFn: () => api.get<GuardianMessage[]>("/api/guardian/me/messages"),
  });
}

export interface GuardianProgressEntry {
  id: string;
  lessonStartAt: string;
  teacherName: string;
  instrumentName: string;
  practiced: string | null;
  parentComment: string | null;
  homework: string | null;
  nextGoal: string | null;
  pieceTitle: string | null;
  pieceDifficulty: number | null;
  pieceComposer: string | null;
  pieceStatus: "Learning" | "Polishing" | "PerformanceReady" | "Archived" | null;
  pieceTargetDate: string | null;
  pieceResourceUrl: string | null;
  createdAt: string;
}

export interface GuardianProgress {
  studentId: string;
  presentCount: number;
  absentCount: number;
  excusedCount: number;
  entries: GuardianProgressEntry[];
}

export function useGuardianProgress(studentId: string | undefined) {
  return useQuery({
    queryKey: ["guardian", "progress", studentId],
    queryFn: () => api.get<GuardianProgress>(`/api/guardian/me/students/${studentId}/progress`),
    enabled: !!studentId,
  });
}

export interface PracticeJournalEntry {
  id: string;
  studentId: string;
  date: string;
  durationMinutes: number;
  goal: string;
  note: string | null;
  parentApproved: boolean;
  createdAt: string;
}

export interface PracticeJournal {
  entries: PracticeJournalEntry[];
  totalMinutes: number;
  badges: string[];
}

export function useGuardianPracticeJournal(studentId: string | undefined) {
  return useQuery({
    queryKey: ["guardian", "practice-journal", studentId],
    queryFn: () => api.get<PracticeJournal>(`/api/guardian/me/students/${studentId}/practice-journal`),
    enabled: !!studentId,
  });
}

export function useCreateGuardianPracticeEntry(studentId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { date: string; durationMinutes: number; goal: string; note?: string }) =>
      api.post<PracticeJournalEntry>(`/api/guardian/me/students/${studentId}/practice-journal`, body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["guardian", "practice-journal", studentId] }),
  });
}

// Velinin okula açtığı ders iptali / telafi saati talebi (docs/10-decisions.md BI). Takvim ancak okul
// onaylayınca değişir; bekleyen talep dersin üstünde ayrıca gösterilir.
export type GuardianRequestStatus = "Pending" | "Approved" | "Rejected" | "Withdrawn" | "Closed";

export interface GuardianLessonRequest {
  id: string;
  studentId: string;
  kind: "Cancel" | "Makeup";
  lessonId: string | null;
  makeupCreditId: string | null;
  startAt: string;
  endAt: string;
  teacherName: string;
  instrumentName: string;
  earnsMakeupCredit: boolean | null;
  note: string | null;
  status: GuardianRequestStatus;
  decisionNote: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

export interface GuardianLessonRequests {
  // Telafi hakkı için derse en az kaç saat kala haber verilmesi gerektiği (okulun kuralı, sunucudan).
  noticeHours: number;
  requests: GuardianLessonRequest[];
}

export function useGuardianLessonRequests() {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: ["guardian", "lesson-requests"],
    queryFn: async () => {
      const previous = queryClient.getQueryData<GuardianLessonRequests>(["guardian", "lesson-requests"]);
      const next = await api.get<GuardianLessonRequests>("/api/guardian/me/lesson-requests");
      // Okul yanıtladıysa takvim ve telafi hakkı da değişmiştir. Önce onlar tazelenir; yoksa
      // "Onaylandı" yazarken iptal edilen ders hâlâ planlı, telafi hakkı "Yok" görünürdü.
      const stillPending = new Set(next.requests.filter((request) => request.status === "Pending").map((request) => request.id));
      if (previous?.requests.some((request) => request.status === "Pending" && !stillPending.has(request.id)))
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ["guardian", "calendar"] }),
          queryClient.invalidateQueries({ queryKey: ["guardian", "billing"] }),
        ]);
      return next;
    },
    // Okulun yanıtı açık ekrana kendiliğinden düşsün.
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
  });
}

export interface GuardianMakeupSlots {
  teacherName: string | null;
  instrumentName: string | null;
  durationMinutes: number;
  // true: saat portaldan seçilemez, okul planlar.
  schoolPlans: boolean;
  slots: string[];
}

export function useGuardianMakeupSlots(creditId: string) {
  return useQuery({
    queryKey: ["guardian", "makeup-slots", creditId],
    queryFn: () => api.get<GuardianMakeupSlots>(`/api/guardian/me/makeup-credits/${creditId}/slots`),
    // Pencere her açılışta güncel saatleri göstersin.
    staleTime: 0,
  });
}

function useGuardianRequestMutation<T>(send: (input: T) => Promise<unknown>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: send,
    // Pencere, talep listede görünene kadar açık kalır; talep takvimi değiştirmediği için gerisi beklenmez.
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["guardian", "lesson-requests"] }),
    // "Saat doldu" ya da "ders iptal edilmiş" yanıtı ekrandaki bilginin eskidiğini söyler.
    onError: () => void queryClient.invalidateQueries({ queryKey: ["guardian"] }),
  });
}

export function useRequestLessonCancel() {
  return useGuardianRequestMutation(({ lessonId, note }: { lessonId: string; note: string }) =>
    api.post(`/api/guardian/me/lessons/${lessonId}/cancel-request`, { note: note.trim() || null }));
}

export function useRequestMakeup() {
  return useGuardianRequestMutation(({ creditId, startAt, note }: { creditId: string; startAt: string; note: string }) =>
    api.post(`/api/guardian/me/makeup-credits/${creditId}/request`, { startAt, note: note.trim() || null }));
}

export function useWithdrawLessonRequest() {
  return useGuardianRequestMutation((requestId: string) => api.post(`/api/guardian/me/lesson-requests/${requestId}/withdraw`));
}
