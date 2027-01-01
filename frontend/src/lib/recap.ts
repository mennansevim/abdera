"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import type { SchoolRecap, StudentRecap } from "./recap-slides";

export function useSchoolRecap(period: string, enabled: boolean) {
  return useQuery({ queryKey: ["recap", "school", period], queryFn: () => api.get<SchoolRecap>(`/api/recap/school?period=${period}`), enabled });
}

export function useStudentRecap(studentId: string, period: string) {
  return useQuery({
    queryKey: ["recap", "student", studentId, period],
    queryFn: () => api.get<StudentRecap>(`/api/recap/students/${studentId}?period=${period}`),
    enabled: Boolean(studentId),
  });
}

// Velilere açılmış dönem (docs/10-decisions.md BL4); null: veliler özet görmüyor.
const GUARDIAN_PERIOD_KEY = ["recap", "guardian-period"];
export function useGuardianRecapPeriod() {
  return useQuery({ queryKey: GUARDIAN_PERIOD_KEY, queryFn: () => api.get<{ period: string | null }>("/api/recap/guardian-period") });
}

export function useSetGuardianRecapPeriod() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (period: string | null) => api.put<{ period: string | null }>("/api/recap/guardian-period", { period }),
    onSuccess: (data) => client.setQueryData(GUARDIAN_PERIOD_KEY, data),
  });
}

// Veli portalı: okulun açtığı dönem ve o dönemde derse gelmiş çocuklar.
export function useGuardianRecapAvailability() {
  return useQuery({ queryKey: ["guardian", "recap"], queryFn: () => api.get<{ period: string | null; studentIds: string[] }>("/api/guardian/me/recap"), staleTime: 5 * 60_000 });
}

export function useGuardianStudentRecap(studentId: string) {
  return useQuery({ queryKey: ["guardian", "recap", studentId], queryFn: () => api.get<StudentRecap>(`/api/guardian/me/students/${studentId}/recap`) });
}

// Bu yıl, içinde bulunulan eğitim dönemi, geçen yıl. Ocak ve şubatta önce geçen yıl gelir:
// yıl özeti o günlerde biten yıl için hazırlanır.
export function recapPeriods(today: Date): string[] {
  const year = today.getFullYear();
  const season = today.getMonth() >= 8 ? year : year - 1;
  const list = [`${year}`, `${season}-${season + 1}`, `${year - 1}`];
  return today.getMonth() <= 1 ? [list[2], list[1], list[0]] : list;
}

export async function recapFile(url: string, name: string): Promise<File> {
  const response = await fetch(url, { credentials: "include" });
  if (!response.ok) throw new Error(`Görsel üretilemedi (${response.status})`);
  return new File([await response.blob()], name, { type: "image/png" });
}

// Telefonda paylaş menüsü (Instagram, WhatsApp); menü yoksa dosyalar indirilir.
export async function shareRecapFiles(files: File[]): Promise<"shared" | "downloaded" | "cancelled"> {
  if (window.matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files })) {
    try {
      await navigator.share({ files });
      return "shared";
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return "cancelled";
      // Görseller hazırlanırken dokunuş izni düşmüş olabilir: indirmeye geç.
    }
  }
  for (const file of files) {
    const href = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = href;
    link.download = file.name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(href), 60_000);
    // Art arda indirmeyi bazı tarayıcılar tek dosyaya düşürüyor.
    await new Promise((resolve) => window.setTimeout(resolve, 250));
  }
  return "downloaded";
}
