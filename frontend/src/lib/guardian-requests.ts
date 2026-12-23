"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";

// Velilerin portaldan açtığı ders iptali / telafi saati talepleri, yönetici tarafı
// (docs/10-decisions.md BI). Velinin kendi görünümü lib/guardian.ts'te.
export interface PendingGuardianRequest {
  id: string;
  studentId: string;
  studentName: string;
  guardianName: string;
  kind: "Cancel" | "Makeup";
  startAt: string;
  endAt: string;
  teacherName: string;
  instrumentName: string;
  // Yalnızca iptalde: onaylanırsa telafi hakkı doğar mı (sunucu talep anına göre hesaplar).
  earnsMakeupCredit: boolean | null;
  makeupExpiresAt: string | null;
  note: string | null;
  createdAt: string;
  // Doluysa talep artık onaylanamaz; nedeni.
  problem: string | null;
}

export function usePendingGuardianRequests() {
  return useQuery({
    queryKey: ["guardian-requests"],
    queryFn: () => api.get<PendingGuardianRequest[]>("/api/guardian-lesson-requests"),
    refetchInterval: 60_000,
  });
}

export function useDecideGuardianRequest() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ requestId, decision, note }: { requestId: string; decision: "approve" | "reject"; note?: string }) =>
      api.post(`/api/guardian-lesson-requests/${requestId}/${decision}`, { note: note?.trim() || null }),
    // Onay takvimi, telafi haklarını ve bildirimleri değiştirir; hatada da liste tazelenir.
    onSettled: () => queryClient.invalidateQueries(),
  });
}
