// People modülü tipleri ve React Query hook'ları - docs/07-api.md.
"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "./api";
import type { CourseKind } from "./billing";

export type StudentStatus = "Active" | "Inactive";
export type TeacherStatus = "Active" | "Inactive";
export type EnrollmentStatus = "Active" | "Paused" | "Ended";

export interface Instrument {
  id: string;
  name: string;
  code: string;
}

export interface Student {
  id: string;
  firstName: string;
  lastName: string;
  birthDate: string;
  status: StudentStatus;
  // Kardeş indirimi açık bir karardır, çıkarım değil (docs/10-decisions.md H13).
  // Yalnızca Admin değiştirebilir; sunucu öğretmenden gelen değeri yok sayar.
  siblingDiscount: boolean;
}

// Satır başına bir KURS KAYDI (öğrenci × enstrüman × öğretmen) - öğrenci başına değil.
// Aidat ve toplu ödeme hep kurs kaydı üzerinden işlediği için enrollmentId burada.
export interface StudentSearchResult {
  studentId: string;
  studentName: string;
  enrollmentId: string;
  courseKind: CourseKind;
  teacherId: string;
  teacherName: string;
  instrumentId: string;
  instrumentName: string;
  guardianPhoneMasked: string | null;
}

export interface AttentionNeededStudent {
  studentId: string;
  studentName: string;
  recentAbsenceCount: number;
  reasons: string[];
}

export function useAttentionNeededStudents() {
  return useQuery({
    queryKey: ["students", "attention-needed"],
    queryFn: () => api.get<AttentionNeededStudent[]>("/api/students/attention-needed"),
  });
}

export interface InstrumentMaintenanceSetting {
  id: string;
  instrumentId: string;
  instrumentName: string;
  maintenanceType: string;
  periodDays: number;
  isEnabled: boolean;
  notificationPreference: "None" | "WhatsApp";
  nextReminderAt: string;
  consentingGuardianCount: number;
}

export function useInstrumentMaintenanceSettings() {
  return useQuery({
    queryKey: ["instrument-maintenance-settings"],
    queryFn: () => api.get<InstrumentMaintenanceSetting[]>("/api/instrument-maintenance-settings"),
  });
}

export function useSaveInstrumentMaintenanceSetting() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ instrumentId, ...body }: { instrumentId: string; maintenanceType: string; periodDays: number; isEnabled: boolean; notificationPreference: "None" | "WhatsApp"; nextReminderAt: string }) =>
      api.put<InstrumentMaintenanceSetting>(`/api/instruments/${instrumentId}/maintenance-setting`, body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["instrument-maintenance-settings"] }),
  });
}

export function useRunDueMaintenanceReminders() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<{ dueSettingCount: number; scheduledCount: number }>("/api/instrument-maintenance-settings/run-due"),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["instrument-maintenance-settings"] }),
  });
}

export interface Guardian {
  id: string;
  firstName: string;
  lastName: string;
  phoneNumber: string;
  notificationConsent: boolean;
}

export interface Teacher {
  id: string;
  firstName: string;
  lastName: string;
  status: TeacherStatus;
  instrumentIds: string[];
  hasLoginAccount: boolean;
  // Yalnızca yöneticiye döner. Veli "gelemiyor"/"gecikecek" dediğinde öğretmene WhatsApp bu numaraya gider.
  phoneNumber?: string | null;
}

export interface TeacherStudentEnrollment {
  studentId: string;
  firstName: string;
  lastName: string;
  enrollmentId: string;
  instrumentId: string;
  instrumentName: string;
  startedAt: string;
}

export interface TeacherOverview {
  teacher: Teacher;
  students: TeacherStudentEnrollment[];
}

export interface Enrollment {
  id: string;
  studentId: string;
  teacherId: string;
  instrumentId: string;
  // Enstrümanın alt dalı (Gitar -> "Elektro", "Bas"): yalnızca bilgi etiketi, serbest metin.
  instrumentVariant: string | null;
  status: EnrollmentStatus;
  startedAt: string;
  endedAt: string | null;
  endReason?: EnrollmentEndReason | null;
  endNote?: string | null;
}

// Kurs kaydı bitirilirken sorulan ayrılma nedeni (issue #14) - sunucudaki EnrollmentEndReason.
export type EnrollmentEndReason = "Moved" | "Financial" | "LostInterest" | "ScheduleConflict" | "SwitchedInstrument" | "Other";
export const ENROLLMENT_END_REASON_LABELS: Record<EnrollmentEndReason, string> = {
  Moved: "Taşındı",
  Financial: "Maddi nedenler",
  LostInterest: "İlgisini kaybetti",
  ScheduleConflict: "Program uymadı",
  SwitchedInstrument: "Başka enstrümana / kursa geçti",
  Other: "Diğer",
};
export const ENROLLMENT_END_NOTE_MAX_LENGTH = 500;

// Alt dal önerileri: alan serbest metin, bunlar yalnızca hızlı seçim. Anahtar enstrüman adı.
export const INSTRUMENT_VARIANT_SUGGESTIONS: Record<string, string[]> = {
  Gitar: ["Klasik", "Elektro", "Bas"],
};
export const INSTRUMENT_VARIANT_MAX_LENGTH = 40;

export function useInstruments() {
  return useQuery({ queryKey: ["instruments"], queryFn: () => api.get<Instrument[]>("/api/instruments") });
}

// Açılır menüler ve listeler ekranda "Ad Soyad" gösteriyor; sunucu ise soyada ve veritabanı
// harmanlamasına göre sıralıyor (Ç/Ö/Ş sona düşüyordu). Burada görünen ada göre, Türkçe
// alfabeyle sıralanır - bu kancayı kullanan her menü birlikte düzelir.
export function byDisplayName<T extends { firstName: string; lastName: string }>(items: T[]): T[] {
  return [...items].sort((a, b) =>
    `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`, "tr-TR", { sensitivity: "base", numeric: true }));
}

export function useStudents() {
  return useQuery({ queryKey: ["students"], queryFn: () => api.get<Student[]>("/api/students"), select: byDisplayName });
}

export interface StudentInstrumentSummary {
  instrumentId: string;
  instrumentName: string;
}

export interface StudentOverview {
  student: Student;
  instruments: StudentInstrumentSummary[];
  // Aktif kurs kayıtlarının en erken başlangıcı (YYYY-MM-DD); aktif kurs yoksa null.
  enrolledSince: string | null;
  // İçinde bulunulan hafta dahil son 4 takvim haftasının (Pzt–Paz) yoklama sayıları, eskiden yeniye.
  recentAttendance: RecentAttendanceWeek[];
}

export interface RecentAttendanceWeek {
  weekStart: string;
  presentCount: number;
  absentCount: number;
  excusedCount: number;
  notMarkedCount: number;
}

// Öğrenci listesindeki enstrüman rozetleri buna dayanır - useTeacherOverviews ile aynı
// desen (N+1 yerine tek toplu istek, bkz. Students.cs OverviewAsync).
export function useStudentOverviews({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: ["student-overviews"], queryFn: () => api.get<StudentOverview[]>("/api/students/overview"), enabled });
}

export function useStudentAutocomplete(query: string) {
  const normalized = query.trim();
  return useQuery({
    queryKey: ["student-search", normalized],
    queryFn: () => api.get<StudentSearchResult[]>(`/api/students/search?query=${encodeURIComponent(normalized)}`),
    enabled: normalized.length >= 2,
    staleTime: 30_000,
  });
}

export function useCreateStudent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { firstName: string; lastName: string; birthDate: string; siblingDiscount?: boolean }) =>
      api.post<Student>("/api/students", body),
    // Öğrenci listesi ekranı "students" değil "student-overviews" sorgusundan besleniyor
    // (satırdaki enstrüman rozetleri için) - yalnızca "students" tazelenince yeni öğrenci
    // ekranda hiç görünmüyordu, kullanıcı sayfayı yenilemek zorunda kalıyordu.
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["students"] });
      queryClient.invalidateQueries({ queryKey: ["student-overviews"] });
    },
  });
}

// Öğrenci künyesi (ad/soyad/doğum tarihi/durum) düzenleme - PATCH /api/students/{id}.
// Liste ekranı "student-overviews"den beslendiği için o anahtar da tazelenir, aksi halde
// ad değişikliği satırda görünmezdi.
export function useUpdateStudent() {
  const queryClient = useQueryClient();
  return useMutation({
    // siblingDiscount gönderilmezse sunucu alana DOKUNMAZ - öğretmenin künye düzenlemesi
    // kardeş indirimini sessizce kapatmasın diye bilinçli olarak opsiyonel. endReason/endNote
    // yalnızca pasife alırken anlamlıdır: biten kurs kayıtlarının ayrılma nedeni.
    mutationFn: ({ studentId, ...body }: { studentId: string; firstName: string; lastName: string; birthDate: string; status: StudentStatus; siblingDiscount?: boolean; endReason?: EnrollmentEndReason; endNote?: string }) =>
      api.patch<Student>(`/api/students/${studentId}`, body),
    onSuccess: (_student, variables) => {
      // Pasife alma takvimi, öğretmen programını ve kurs kayıtlarını da değiştirir.
      if (variables.status === "Inactive") {
        queryClient.invalidateQueries();
        return;
      }
      queryClient.invalidateQueries({ queryKey: ["students"] });
      queryClient.invalidateQueries({ queryKey: ["student-overviews"] });
    },
  });
}

// "Pasife al" onay penceresinin sayıları (docs/10-decisions.md AI). requiresAdmin: öğrencinin
// başka öğretmenle de dersi var, öğretmen bu öğrenciyi pasife alamaz.
export interface StudentDeactivationImpact {
  futureLessons: number;
  activeEnrollments: number;
  teachers: string[];
  requiresAdmin: boolean;
}

export function useStudentDeactivationImpact(studentId: string) {
  return useQuery({
    queryKey: ["student-deactivation-impact", studentId],
    queryFn: () => api.get<StudentDeactivationImpact>(`/api/students/${studentId}/deactivation-impact`),
    // Sayılar her açılışta taze olmalı: onay metni "kaç ders kalkacak" sorusunun cevabı.
    gcTime: 0,
  });
}

export function useUpdateGuardian(studentId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ guardianId, ...body }: { guardianId: string; firstName: string; lastName: string; phoneNumber: string; notificationConsent?: boolean }) =>
      api.patch<Guardian>(`/api/guardians/${guardianId}`, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["student-guardians", studentId] });
      queryClient.invalidateQueries({ queryKey: ["guardians"] });
    },
  });
}

export function useGuardians() {
  return useQuery({ queryKey: ["guardians"], queryFn: () => api.get<Guardian[]>("/api/guardians") });
}

export function useCreateGuardian() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { firstName: string; lastName: string; phoneNumber: string }) =>
      api.post<Guardian>("/api/guardians", body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["guardians"] }),
  });
}

// docs/10-decisions.md AA1: okul veliye rastgele 6 haneli yeni bir giriş şifresi verir. Şifre
// WhatsApp'tan gitmez (R2); yönetici yanıttaki düz metni görüp iletir. Yalnızca Admin.
export function useResetGuardianPassword() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (guardianId: string) =>
      api.post<{ id: string; phoneNumber: string; password: string; message: string }>(`/api/guardians/${guardianId}/reset-password`, {}),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["guardian-logins"] }),
  });
}

// docs/10-decisions.md AA: veli giriş bilgilerini okul yönetir. Listede şifre yok, yalnızca
// durumu; düz metin "Şifreyi göster" ile tek veli için sunucudan istenir (audit'e düşer).
export type GuardianPasswordState = "Default" | "Issued" | "GuardianSet" | "Legacy";

export const GUARDIAN_PASSWORD_STATE_LABEL: Record<GuardianPasswordState, string> = {
  Default: "Şifre verilmedi",
  Issued: "Okulun verdiği şifre",
  GuardianSet: "Velinin kendi şifresi",
  Legacy: "Eski şifre geçersiz",
};

// docs/10-decisions.md AV: şifreden ayrı ikinci eksen - veli portalı/uygulamayı kullanıyor mu.
// Hesabı sunucu yapar (Guardians.AccessStatusOf, 30 günlük pencere); ön yüz yalnızca gösterir.
export type GuardianAccessStatus = "NeverLoggedIn" | "Active" | "Dormant";

export const GUARDIAN_ACCESS_STATUS_LABEL: Record<GuardianAccessStatus, string> = {
  Active: "Aktif",
  Dormant: "30+ gündür girmedi",
  NeverLoggedIn: "Hiç girmedi",
};

export interface GuardianLogin {
  id: string;
  firstName: string;
  lastName: string;
  phoneNumber: string;
  studentNames: string[];
  passwordState: GuardianPasswordState;
  accessStatus: GuardianAccessStatus;
  firstLoginAt: string | null;
  lastLoginAt: string | null;
  lastSeenAt: string | null;
  notificationConsent: boolean;
  createdAt: string;
}

// "az önce", "2 saat önce", "dün", "3 hafta önce" - son görülme sütunu için.
export function relativeTimeTr(iso: string, now: number = Date.now()) {
  const seconds = Math.round((new Date(iso).getTime() - now) / 1000);
  const abs = Math.abs(seconds);
  if (abs < 60) return "az önce";
  const format = new Intl.RelativeTimeFormat("tr-TR", { numeric: "auto" });
  const steps: [Intl.RelativeTimeFormatUnit, number][] = [["minute", 60], ["hour", 3600], ["day", 86400], ["week", 604800], ["month", 2629800], ["year", 31557600]];
  let unit = steps[0];
  for (const step of steps) if (abs >= step[1]) unit = step;
  return format.format(Math.round(seconds / unit[1]), unit[0]);
}

export function formatDateTimeTr(iso: string) {
  return new Date(iso).toLocaleString("tr-TR", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function useGuardianLogins() {
  return useQuery({ queryKey: ["guardian-logins"], queryFn: () => api.get<GuardianLogin[]>("/api/guardians/logins") });
}

export function useRevealGuardianPassword() {
  return useMutation({
    mutationFn: (guardianId: string) =>
      api.post<{ id: string; phoneNumber: string; password: string | null; passwordState: GuardianPasswordState }>(
        `/api/guardians/${guardianId}/reveal-password`, {}),
  });
}

// Veliye iletilecek hazır metin: panel adresi + kullanıcı adı + şifre. Yönetici kopyalayıp
// kendi telefonundan gönderir (işletme hesabı şifre içeren mesaj gönderemiyor, R2).
export function guardianCredentialMessage(phoneNumber: string, password: string, origin: string) {
  return `Abdera veli paneli giriş bilgileriniz:\n${origin}/parent/login\nKullanıcı adı: ${localPhone(phoneNumber)}\nŞifre: ${password}`;
}

// +905551234567 → 05551234567: veli giriş ekranına yazdığı biçim. Giriş her iki biçimi de kabul eder.
export function localPhone(phoneNumber: string) {
  return phoneNumber.startsWith("+90") ? `0${phoneNumber.slice(3)}` : phoneNumber;
}

export interface StudentGuardianLink {
  id: string;
  firstName: string;
  lastName: string;
  phoneNumber: string;
  relationship: string | null;
  isPrimary: boolean;
  notificationConsent: boolean;
}

export function useStudentGuardians(studentId: string) {
  return useQuery({
    queryKey: ["student-guardians", studentId],
    queryFn: () => api.get<StudentGuardianLink[]>(`/api/students/${studentId}/guardians`),
    enabled: !!studentId,
  });
}

export interface GuardianPhoneLookup {
  id: string;
  firstName: string;
  lastName: string;
  phoneNumber: string;
  studentNames: string[];
}

// "Bu numara zaten kayıtlı" çakışmasında mevcut veliyi bulmak için (yalnızca yönetici).
export function lookupGuardianByPhone(phone: string) {
  return api.get<GuardianPhoneLookup>(`/api/guardians/by-phone?phone=${encodeURIComponent(phone)}`);
}

export function useLinkGuardian(studentId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { guardianId: string; relationship?: string; isPrimary: boolean }) =>
      api.post(`/api/students/${studentId}/guardians`, body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["student-guardians", studentId] }),
  });
}

// Yakınlık öğrenci-veli bağına aittir; kardeşin kaydındaki yakınlığı değiştirmez. Boş metin temizler.
export function useUpdateGuardianRelationship(studentId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ guardianId, relationship }: { guardianId: string; relationship: string }) =>
      api.patch(`/api/students/${studentId}/guardians/${guardianId}`, { relationship }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["student-guardians", studentId] });
      queryClient.invalidateQueries({ queryKey: ["student-analysis", studentId] });
    },
  });
}

// Formda çoğunlukla "yeni veli ekle" akışı olduğu için oluşturma + ilişkilendirmeyi
// tek mutation'da birleştirir - iki ayrı API çağrısını UI'da tekrar tekrar yazmamak için.
export function useCreateAndLinkGuardian(studentId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: {
      firstName: string;
      lastName: string;
      phoneNumber: string;
      relationship?: string;
      isPrimary: boolean;
    }) => {
      const guardian = await api.post<Guardian>("/api/guardians", {
        firstName: body.firstName,
        lastName: body.lastName,
        phoneNumber: body.phoneNumber,
      });
      return api.post(`/api/students/${studentId}/guardians`, {
        guardianId: guardian.id,
        relationship: body.relationship,
        isPrimary: body.isPrimary,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["student-guardians", studentId] });
      queryClient.invalidateQueries({ queryKey: ["guardians"] });
    },
  });
}

export function useTeachers() {
  return useQuery({ queryKey: ["teachers"], queryFn: () => api.get<Teacher[]>("/api/teachers"), select: byDisplayName });
}

export function useTeacherOverviews(enabled = true) {
  return useQuery({
    queryKey: ["teacher-overviews"],
    queryFn: () => api.get<TeacherOverview[]>("/api/teachers/overview"),
    enabled,
  });
}

export interface CreateTeacherResponse {
  teacher: Teacher;
  temporaryPassword: string | null;
}

export function useCreateTeacher() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { firstName: string; lastName: string; instrumentIds: string[]; email?: string; phoneNumber?: string }) =>
      api.post<CreateTeacherResponse>("/api/teachers", body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["teachers"] });
      queryClient.invalidateQueries({ queryKey: ["teacher-overviews"] });
    },
  });
}

// Öğretmen künyesi/enstrümanları/durumu düzenleme - PATCH /api/teachers/{id}. Bu uç
// zaten backend'de vardı (Teachers.cs UpdateAsync) ama arayüzde hiç kullanılmıyordu -
// yalnızca oluşturma sırasında enstrüman seçilebiliyordu, sonradan değiştirilemiyordu
// (kullanıcı isteği: "öğretmen ayarlarında kaç enstrüman çalabileceği seçilmeli").
export function useUpdateTeacher(teacherId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    // phoneNumber gönderilmezse numaraya dokunulmaz; boş metin numarayı siler.
    mutationFn: (body: { firstName: string; lastName: string; status: TeacherStatus; instrumentIds: string[]; phoneNumber?: string }) =>
      api.patch<Teacher>(`/api/teachers/${teacherId}`, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["teachers"] });
      queryClient.invalidateQueries({ queryKey: ["teacher-overviews"] });
    },
  });
}

export function useResetTeacherPassword(teacherId: string) {
  return useMutation({
    mutationFn: () => api.post<{ temporaryPassword: string }>(`/api/teachers/${teacherId}/reset-password`),
  });
}

export function useCreateStudentForTeacher(teacherId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { firstName: string; lastName: string; birthDate: string; instrumentId: string; startedAt: string; courseKind?: CourseKind }) =>
      api.post<TeacherStudentEnrollment>(`/api/teachers/${teacherId}/students`, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["students"] });
      queryClient.invalidateQueries({ queryKey: ["student-overviews"] });
      queryClient.invalidateQueries({ queryKey: ["teacher-overviews"] });
      // Kurs kaydı açılırken o ayın aidatı da sunucuda açılır (EnrollmentReceivableOpener) -
      // aidat ekranı eski "Aidat açılmadı" durumunu göstermesin.
      queryClient.invalidateQueries({ queryKey: ["billing-dues"] });
      queryClient.invalidateQueries({ queryKey: ["student-billing"] });
    },
  });
}

export interface GuardianCredential {
  guardianId: string;
  phoneNumber: string;
  password: string;
  // Sunucunun gönderim sonucu: veli onayı kapalıysa şifre WhatsApp'tan GİTMEZ, metin bunu söyler.
  deliveryMessage: string;
}

export interface RegisterStudentInput {
  student: { firstName: string; lastName: string; birthDate: string };
  teacherId: string;
  instrumentId: string;
  startedAt: string;
  guardian: { firstName: string; lastName: string; phoneNumber: string; relationship?: string };
  // Numara zaten bir kardeşin velisine aitse yönetici o veliyi seçer: yeni veli açılmaz,
  // şifresi de SIFIRLANMAZ (kardeşin velisi mevcut şifresiyle girmeye devam etmeli).
  existingGuardianId?: string;
  lesson?: { dayOfWeek: string; startTime: string; durationMinutes: number };
}

export interface RegisterStudentResult {
  studentId: string;
  enrollmentId: string;
  // Mevcut veli bağlandıysa şifre üretilmez - null.
  guardian: GuardianCredential | null;
  lessonScheduled: boolean;
  lessonWarning: string | null;
}

// docs/13 Pillar C + UX-2: tek-ekran kayıt. Backend'de birleşik bir uç yok (dikey dilim
// mimarisi, her use-case ayrı) - bu yüzden orkestrasyonu istemcide tek mutation'da toplarız:
// öğrenci+kayıt -> veli -> bağlama -> şifre (WhatsApp) -> (opsiyonel) ders günü. Ders serisi
// çakışırsa kayıt yine başarılıdır; uyarı döner (öğrenci/veli zaten oluşmuştur).
export function useRegisterStudent() {
  const queryClient = useQueryClient();
  return useMutation<RegisterStudentResult, unknown, RegisterStudentInput>({
    mutationFn: async (input) => {
      // Veli ÖNCE çözülür: numara çakışırsa (409) hiçbir şey oluşmadan durur. Eskiden önce
      // öğrenci açılıyordu; veli hatasında öğrenci velisiz kalıyor ve her yeni denemede bir
      // kopyası daha oluşuyordu (kullanıcı geri bildirimi, gerçek hata).
      const guardianId = input.existingGuardianId ?? (await api.post<Guardian>("/api/guardians", {
        firstName: input.guardian.firstName,
        lastName: input.guardian.lastName,
        phoneNumber: input.guardian.phoneNumber,
      })).id;

      const created = await api.post<TeacherStudentEnrollment>(`/api/teachers/${input.teacherId}/students`, {
        firstName: input.student.firstName,
        lastName: input.student.lastName,
        birthDate: input.student.birthDate,
        instrumentId: input.instrumentId,
        startedAt: input.startedAt,
      });

      await api.post(`/api/students/${created.studentId}/guardians`, {
        guardianId,
        relationship: input.guardian.relationship,
        isPrimary: true,
      });
      const cred = input.existingGuardianId
        ? null
        : await api.post<{ id: string; phoneNumber: string; password: string; message: string }>(
            `/api/guardians/${guardianId}/reset-password`,
            {},
          );

      let lessonScheduled = false;
      let lessonWarning: string | null = null;
      if (input.lesson) {
        try {
          await api.post("/api/lesson-series", {
            enrollmentId: created.enrollmentId,
            dayOfWeek: input.lesson.dayOfWeek,
            startTime: input.lesson.startTime,
            durationMinutes: input.lesson.durationMinutes,
            // Program formdaki başlangıç tarihinden başlar. Eskiden bugünün UTC tarihi gidiyordu:
            // ileri tarihli kayıtta dersler hemen başlıyor, İstanbul'da 00:00-03:00 arası da dünden
            // başlıyordu. Geçmiş bir tarih sorun değil: sunucu dersleri bugünden itibaren üretir.
            effectiveFrom: input.startedAt,
          });
          lessonScheduled = true;
        } catch (err) {
          lessonWarning =
            err instanceof ApiError ? err.detail ?? err.title : "Ders günü kaydedilemedi, sonra takvimden ekleyebilirsin.";
        }
      }

      return {
        studentId: created.studentId,
        enrollmentId: created.enrollmentId,
        guardian: cred
          ? { guardianId, phoneNumber: cred.phoneNumber, password: cred.password, deliveryMessage: cred.message }
          : null,
        lessonScheduled,
        lessonWarning,
      };
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["students"] });
      queryClient.invalidateQueries({ queryKey: ["student-overviews"] });
      queryClient.invalidateQueries({ queryKey: ["teacher-overviews"] });
      queryClient.invalidateQueries({ queryKey: ["guardians"] });
      queryClient.invalidateQueries({ queryKey: ["calendar"] });
      // Kurs kaydı açılırken o ayın aidatı da sunucuda açılır (EnrollmentReceivableOpener).
      queryClient.invalidateQueries({ queryKey: ["billing-dues"] });
      queryClient.invalidateQueries({ queryKey: ["student-billing"] });
    },
  });
}

export function useEnrollments(studentId: string) {
  return useQuery({
    queryKey: ["enrollments", studentId],
    queryFn: () => api.get<Enrollment[]>(`/api/students/${studentId}/enrollments`),
    enabled: !!studentId,
  });
}

export function useCreateEnrollment(studentId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { teacherId: string; instrumentId: string; startedAt: string }) =>
      api.post<Enrollment>(`/api/students/${studentId}/enrollments`, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["enrollments", studentId] });
      queryClient.invalidateQueries({ queryKey: ["student-overviews"] });
      queryClient.invalidateQueries({ queryKey: ["teacher-overviews"] });
      // Kurs kaydı açılırken o ayın aidatı da sunucuda açılır (EnrollmentReceivableOpener) -
      // aidat ekranı eski "Aidat açılmadı" durumunu göstermesin.
      queryClient.invalidateQueries({ queryKey: ["billing-dues"] });
      queryClient.invalidateQueries({ queryKey: ["student-billing"] });
    },
  });
}

// Boş metin alt dalı kaldırır. Öğretmen yalnızca kendi kurs kaydında değiştirebilir (sunucu denetler).
export function useSetInstrumentVariant(studentId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ enrollmentId, instrumentVariant }: { enrollmentId: string; instrumentVariant: string | null }) =>
      api.put<Enrollment>(`/api/students/${studentId}/enrollments/${enrollmentId}/instrument-variant`, { instrumentVariant }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["enrollments", studentId] });
    },
  });
}

export function useEndEnrollment(studentId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ enrollmentId, reason, note }: { enrollmentId: string; reason: EnrollmentEndReason; note?: string }) =>
      api.post(`/api/students/${studentId}/enrollments/${enrollmentId}/end`, { reason, note: note || null }),
    onSuccess: () => {
      // Sonlanan kayıt "ilgi gerektirebilecek öğrenciler" listesinden düşer.
      queryClient.invalidateQueries({ queryKey: ["students", "attention-needed"] });
      queryClient.invalidateQueries({ queryKey: ["enrollments", studentId] });
      queryClient.invalidateQueries({ queryKey: ["student-overviews"] });
      queryClient.invalidateQueries({ queryKey: ["teacher-overviews"] });
      // Kurs kaydı açılırken o ayın aidatı da sunucuda açılır (EnrollmentReceivableOpener) -
      // aidat ekranı eski "Aidat açılmadı" durumunu göstermesin.
      queryClient.invalidateQueries({ queryKey: ["billing-dues"] });
      queryClient.invalidateQueries({ queryKey: ["student-billing"] });
      queryClient.invalidateQueries({ queryKey: ["calendar"] });
      queryClient.invalidateQueries({ queryKey: ["student-billing", studentId] });
    },
  });
}

// --- Kalıcı silme -----------------------------------------------------------------
// Projenin geri kalanında kayıt silinmez, pasife alınır. Bu uçlar kullanıcının açık
// talebiyle eklenen bilinçli istisna ("öğretmen gitti diyelim ... tamamen silme opsiyonu
// olmalı"). Arayüz önce ne silineceğini gösterir, sonra onay ister.

export interface StudentDeletionImpact {
  studentId: string;
  studentName: string;
  enrollments: number;
  lessons: number;
  attendances: number;
  receivables: number;
  payments: number;
  collectedAmount: number;
  currency: string;
  makeupCredits: number;
  assessments: number;
  showItems: number;
  guardiansToDelete: number;
}

export interface TeacherDeletionImpact {
  teacherId: string;
  teacherName: string;
  enrollments: number;
  affectedStudents: number;
  lessons: number;
  receivables: number;
  payments: number;
  collectedAmount: number;
  currency: string;
  availabilities: number;
  timeOffs: number;
  assessments: number;
  lessonNotes: number;
  showItems: number;
  weeklyPayouts: number;
  paidToTeacher: number;
  hasUserAccount: boolean;
}

export function useStudentDeletionImpact(studentId: string | null) {
  return useQuery({
    queryKey: ["student-deletion-impact", studentId],
    queryFn: () => api.get<StudentDeletionImpact>(`/api/students/${studentId}/deletion-impact`),
    enabled: !!studentId,
  });
}

export function useTeacherDeletionImpact(teacherId: string | null) {
  return useQuery({
    queryKey: ["teacher-deletion-impact", teacherId],
    queryFn: () => api.get<TeacherDeletionImpact>(`/api/teachers/${teacherId}/deletion-impact`),
    enabled: !!teacherId,
  });
}

export function useDeleteStudent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ studentId, force }: { studentId: string; force?: boolean }) =>
      api.delete<StudentDeletionImpact>(`/api/students/${studentId}${force ? "?force=true" : ""}`),
    onSuccess: () => {
      // Silinen kişi neredeyse her ekranda görünüyor - hepsi tazelensin.
      queryClient.invalidateQueries();
    },
  });
}

export function useDeleteTeacher() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ teacherId, force, reassignTo }: { teacherId: string; force?: boolean; reassignTo?: string | null }) => {
      const params = new URLSearchParams();
      if (force) params.set("force", "true");
      if (reassignTo) params.set("reassignTo", reassignTo);
      const query = params.toString();
      return api.delete<TeacherDeletionImpact>(`/api/teachers/${teacherId}${query ? `?${query}` : ""}`);
    },
    onSuccess: () => queryClient.invalidateQueries(),
  });
}

// --- Öğrenci silme talepleri -------------------------------------------------------
// Öğretmen kendi öğrencisini ekleyip düzenleyebilir ama silemez; silme yöneticinin
// onayından geçer (docs/10-decisions.md J2).

export type StudentDeletionRequestStatus = "Pending" | "Approved" | "Rejected";

export interface StudentDeletionRequestRow {
  id: string;
  studentId: string;
  studentName: string;
  requestedBy: string;
  requestedByName: string;
  reason: string;
  status: StudentDeletionRequestStatus;
  decisionNote: string | null;
  createdAt: string;
  resolvedAt: string | null;
  // Yalnızca yöneticiye ve yalnızca bekleyen taleplerde dolu - neyi onayladığını görsün.
  impact: StudentDeletionImpact | null;
}

export function useStudentDeletionRequests(status?: StudentDeletionRequestStatus, options?: { enabled?: boolean }) {
  const query = status ? `?status=${status}` : "";
  return useQuery({
    queryKey: ["student-deletion-requests", status ?? "all"],
    queryFn: () => api.get<StudentDeletionRequestRow[]>(`/api/student-deletion-requests${query}`),
    enabled: options?.enabled ?? true,
  });
}

export function useRequestStudentDeletion() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ studentId, reason }: { studentId: string; reason: string }) =>
      api.post<StudentDeletionRequestRow>(`/api/students/${studentId}/deletion-requests`, { reason }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["student-deletion-requests"] }),
  });
}

export function useDecideStudentDeletionRequest() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ requestId, decision, note }: { requestId: string; decision: "approve" | "reject"; note?: string }) =>
      api.post(`/api/student-deletion-requests/${requestId}/${decision}`, { note: note ?? null }),
    // Onay bir öğrenciyi silebilir - neredeyse her liste etkilenir.
    onSuccess: () => queryClient.invalidateQueries(),
  });
}

// Veli telefonu backend'de E.164 (+905551234567) saklanır; wa.me yalnızca rakam ister.
// Eski/elle girilmiş "0555..." biçimi de Türkiye koduna çevrilir (PhoneNumberNormalizer ile aynı kural).
export function whatsAppChatUrl(phoneNumber: string) {
  let digits = phoneNumber.replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("0")) digits = `90${digits.slice(1)}`;
  else if (digits.length === 10 && digits.startsWith("5")) digits = `90${digits}`;
  return `https://wa.me/${digits}`;
}
