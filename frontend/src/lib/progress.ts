"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";

export interface ProgressEntry {
  id: string;
  lessonId: string;
  teacherId: string;
  instrumentId: string;
  lessonStartAt: string;
  createdAt: string;
  teacherName: string;
  instrumentName: string;
  practiced: string | null;
  note: string | null;
  homework: string | null;
  nextGoal: string | null;
  pieceTitle: string | null;
  pieceDifficulty: number | null;
  pieceComposer: string | null;
  pieceStatus: "Learning" | "Polishing" | "PerformanceReady" | "Archived" | null;
  pieceTargetDate: string | null;
  pieceResourceUrl: string | null;
  pieceResourceVisibleToGuardian: boolean;
  parentComment: string | null;
  parentCommentApprovedAt: string | null;
  rating: number | null;
}

export interface StudentProgress {
  studentId: string;
  studentName: string;
  entryCount: number;
  lastEntryAt: string | null;
  entries: ProgressEntry[];
  skillAssessments: SkillAssessmentEntry[];
}

export interface SkillAssessmentEntry {
  id: string;
  skillDefinitionId: string;
  skillCode: string;
  skillLabel: string;
  teacherId: string;
  teacherName: string;
  lessonId: string | null;
  score: number;
  note: string | null;
  assessedAt: string;
}

export function useStudentProgress(studentId: string) {
  return useQuery({
    queryKey: ["student-progress", studentId],
    queryFn: () => api.get<StudentProgress>(`/api/students/${studentId}/progress`),
    enabled: !!studentId,
  });
}

// Yapay zekâ yorumları 4 haftalık dönemler halinde (backend StudentProgressSummary.cs,
// docs/10-decisions.md AS): her dönem bitince bir kez üretilir, eski yorumlar kalır. En yeni
// dönem önce gelir. Bir açılışta en fazla iki dönem üretildiği için birkaç saniye sürebilir.
export type ProgressPeriodStatus = "Ready" | "Waiting" | "Queued" | "Unavailable" | "Failed";

export interface ProgressPeriodSummary {
  start: string;
  // Dönemin son günü (dahil), YYYY-MM-DD.
  end: string;
  isCurrent: boolean;
  noteCount: number;
  status: ProgressPeriodStatus;
  summary: string | null;
  generatedAt: string | null;
  // Sağlayıcı geçici hata verdiyse son üretilen yorum döner; yeni notları henüz kapsamıyor.
  isStale: boolean;
}

export interface ProgressSummaries {
  aiAvailable: boolean;
  periods: ProgressPeriodSummary[];
}

export function useProgressSummaries(studentId: string) {
  return useQuery({
    queryKey: ["student-progress-summaries", studentId],
    queryFn: () => api.get<ProgressSummaries>(`/api/students/${studentId}/progress-summaries`),
    enabled: !!studentId,
    staleTime: 5 * 60_000,
  });
}

// Gelişim çizgisi (backend StudentGrowth.cs + GrowthTrack.cs, AS). Hesap sunucuda; ön yüz
// yalnızca çizer. Her enstrümana ayrı çizgi.
export type GrowthPointKind = "Rated" | "Unrated" | "Absent" | "Excused";

export interface GrowthPoint {
  lessonId: string;
  startAt: string;
  kind: GrowthPointKind;
  rating: number | null;
  ratingInferred: boolean;
  delta: number;
  score: number;
  note: string | null;
}

export interface GrowthTrack {
  instrumentId: string;
  instrumentName: string;
  score: number;
  lessonsToTakdirGood: number;
  lessonsToTakdirExcellent: number;
  points: GrowthPoint[];
}

export interface StudentGrowth {
  startScore: number;
  takdirScore: number;
  tesekkurScore: number;
  tracks: GrowthTrack[];
}

export function useStudentGrowth(studentId: string) {
  return useQuery({
    queryKey: ["student-growth", studentId],
    queryFn: () => api.get<StudentGrowth>(`/api/students/${studentId}/growth`),
    enabled: !!studentId,
  });
}

// Yoklaması "geldi" girilmiş ama notu yazılmamış, bitmiş dersler (son 14 gün) - öğretmenin
// ana ekranındaki hatırlatma kartı ve zildeki "n dersin yorumu bekliyor" aynı listeden beslenir
// (backend PendingLessonNotes.cs). Yalnızca öğretmen hesabında vardır; yönetici için 403 döner.
export interface PendingLessonNote {
  lessonId: string;
  startAt: string;
  endAt: string;
  studentId: string;
  studentName: string;
  instrumentId: string;
  instrumentName: string;
}

export interface PendingLessonNoteList {
  items: PendingLessonNote[];
  lookbackDays: number;
}

export function usePendingLessonNotes(options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: ["pending-lesson-notes"],
    queryFn: () => api.get<PendingLessonNoteList>("/api/me/pending-lesson-notes"),
    enabled: options?.enabled ?? true,
  });
}

export function useCreateProgressNote(studentId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: {
      lessonId: string;
      practiced?: string;
      note?: string;
      homework?: string;
      nextGoal?: string;
      pieceTitle?: string;
      pieceDifficulty?: number;
      pieceComposer?: string;
      pieceStatus?: "Learning" | "Polishing" | "PerformanceReady" | "Archived";
      pieceTargetDate?: string;
      pieceResourceUrl?: string;
      pieceResourceVisibleToGuardian?: boolean;
      rating?: number;
    }) => {
      const { lessonId, ...note } = body;
      return api.post(`/api/lessons/${lessonId}/notes`, note);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["student-progress", studentId] });
      queryClient.invalidateQueries({ queryKey: ["student-progress-summaries", studentId] });
      queryClient.invalidateQueries({ queryKey: ["student-growth", studentId] });
      queryClient.invalidateQueries({ queryKey: ["previous-lesson-note"] });
      queryClient.invalidateQueries({ queryKey: ["calendar"] });
      queryClient.invalidateQueries({ queryKey: ["pending-lesson-notes"] });
      queryClient.invalidateQueries({ queryKey: ["staff-notifications"] });
      queryClient.invalidateQueries({ queryKey: ["lesson-notes"] });
    },
  });
}

export function useSetParentComment(studentId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ noteId, parentComment, approve }: { noteId: string; parentComment: string; approve: boolean }) =>
      api.put<ProgressEntry>(`/api/lesson-notes/${noteId}/parent-comment`, { parentComment, approve }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["student-progress", studentId] }),
  });
}

export function useRevokeParentComment(studentId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (noteId: string) => api.post<ProgressEntry>(`/api/lesson-notes/${noteId}/parent-comment/revoke`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["student-progress", studentId] }),
  });
}

// Öğretmen yalnızca kendi yazdığı notu silebilir (backend LessonNotes.DeleteAsync). Silme
// dönem yorumunu, gelişim çizgisini ve yorum bekleyen ders listesini de etkiler.
export function useDeleteLessonNote(studentId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (noteId: string) => api.delete<void>(`/api/lesson-notes/${noteId}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["student-progress", studentId] });
      queryClient.invalidateQueries({ queryKey: ["student-progress-summaries", studentId] });
      queryClient.invalidateQueries({ queryKey: ["student-growth", studentId] });
      queryClient.invalidateQueries({ queryKey: ["previous-lesson-note"] });
      queryClient.invalidateQueries({ queryKey: ["pending-lesson-notes"] });
      queryClient.invalidateQueries({ queryKey: ["lesson-notes"] });
      queryClient.invalidateQueries({ queryKey: ["staff-notifications"] });
    },
  });
}
