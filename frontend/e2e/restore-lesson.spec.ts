import { expect, test, type Page } from "@playwright/test";

// docs/10-decisions.md AZ: sabah iptal edilen ders, veli "yetişiyoruz" deyince geri konur.
// Takvim iptal edilen dersi göstermediği için giriş noktaları: başlıktaki "n iptal" listesi,
// telafi penceresi ve dersin ayrıntısı (bildirimden).
const STUDENT = "Deneme Öğrencisi";

async function mockApi(page: Page, options: { role?: "Admin" | "Teacher"; start?: Date; conflictFirst?: boolean } = {}) {
  const start = options.start ?? new Date();
  if (!options.start) start.setHours(15, 0, 0, 0);
  const expiresAt = new Date(start);
  expiresAt.setDate(expiresAt.getDate() + 60);
  let status = "Cancelled";
  let attempts = 0;
  const restores: { startAt?: string }[] = [];
  const lesson = () => ({
    id: "lesson-1", lessonSeriesId: "series-1", startAt: start.toISOString(), endAt: new Date(start.getTime() + 45 * 60_000).toISOString(),
    status, studentId: "student-1", studentName: STUDENT, teacherId: "teacher-1", teacherName: "Ayşe Öğretmen",
    instrumentId: "instrument-1", instrumentName: "Piyano", rsvpResponse: "Unknown",
  });

  await page.route("**/api/**", async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    const json = (body: unknown) => route.fulfill({ json: body });
    if (pathname === "/api/auth/me") return json({ id: "user-1", email: "personel@example.com", role: options.role ?? "Teacher", mustChangePassword: false, teacherId: options.role === "Admin" ? null : "teacher-1", instrumentIds: ["instrument-1"] });
    if (pathname === "/api/me/notifications") return json({ items: [], unreadCount: 0 });
    if (pathname === "/api/bank-transactions" || pathname === "/api/notifications") return json({ items: [], totalCount: 0, page: 1, pageSize: 1 });
    if (pathname === "/api/calendar") return json([lesson()]);
    if (pathname === "/api/lessons/lesson-1") return json(lesson());
    if (pathname === "/api/lessons/lesson-1/restore") {
      restores.push(route.request().postDataJSON());
      if (options.conflictFirst && attempts++ === 0) return route.fulfill({ status: 409, json: { title: "Çakışma", detail: "Bu saat dolu: öğretmenin veya öğrencinin başka bir dersi var. Aynı gün içinde başka bir saat seçin." } });
      status = "Normal";
      return json({ lessonId: "lesson-1", startAt: start.toISOString(), makeupCreditRevoked: true });
    }
    if (pathname === "/api/students") return json([{ id: "student-1", firstName: "Deneme", lastName: "Öğrencisi", birthDate: "2014-01-01", status: "Active" }]);
    if (pathname === "/api/teachers") return json([{ id: "teacher-1", firstName: "Ayşe", lastName: "Öğretmen", status: "Active", instrumentIds: ["instrument-1"] }]);
    if (pathname === "/api/instruments") return json([{ id: "instrument-1", code: "PIANO", name: "Piyano" }]);
    if (pathname === "/api/students/student-1/enrollments") return json([{ id: "enrollment-1", studentId: "student-1", teacherId: "teacher-1", instrumentId: "instrument-1", status: "Active", startedAt: "2026-01-01", endedAt: null }]);
    if (pathname === "/api/students/student-1/makeup-credits") return json(status === "Cancelled" ? [{ id: "credit-1", studentId: "student-1", sourceLessonId: "lesson-1", earnedReason: "SchoolCancelled", earnedAt: start.toISOString(), expiresAt: expiresAt.toISOString(), status: "Available", usedLessonId: null, sourceLessonStartAt: start.toISOString(), sourceInstrumentId: "instrument-1" }] : []);
    return json([]);
  });
  return { restores, start };
}

test("a cancelled lesson goes back to its own time from the week's cancelled list", async ({ page }) => {
  const { restores } = await mockApi(page);
  await page.goto("/dashboard/calendar");
  await page.getByRole("button", { name: "Bu haftanın iptal edilen dersleri (1)" }).click();
  const dialog = page.getByRole("dialog", { name: "İptal edilen dersler" });
  await dialog.getByRole("button", { name: `${STUDENT} dersini geri koy` }).click();
  await expect(dialog.getByLabel("Ders saati")).toHaveValue("15:00");
  await dialog.getByRole("button", { name: "Dersi geri koy", exact: true }).click();

  await expect(dialog).toBeHidden();
  await expect(page.getByText(/programa geri kondu: .* 15:00\. Telafi hakkı geri alındı\./)).toBeVisible();
  await expect(page.getByRole("button", { name: /iptal edilen dersleri/ })).toHaveCount(0);
  expect(restores).toEqual([{}]);
});

test("a filled slot is explained and another time of the same day can be written", async ({ page }) => {
  const { restores, start } = await mockApi(page, { conflictFirst: true });
  await page.goto("/dashboard/calendar");
  await page.getByRole("button", { name: /iptal edilen dersleri/ }).click();
  const dialog = page.getByRole("dialog", { name: "İptal edilen dersler" });
  await dialog.getByRole("button", { name: `${STUDENT} dersini geri koy` }).click();
  await dialog.getByRole("button", { name: "Dersi geri koy", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("Bu saat dolu");

  await dialog.getByLabel("Ders saati").fill("16:30");
  await dialog.getByRole("button", { name: "Dersi geri koy", exact: true }).click();
  await expect(dialog).toBeHidden();
  const expected = new Date(start);
  expected.setHours(16, 30, 0, 0);
  expect(restores[1]).toEqual({ startAt: expected.toISOString() });
});

test("the makeup window offers to undo the cancellation instead of starting from tomorrow", async ({ page }) => {
  const { restores } = await mockApi(page);
  await page.goto("/dashboard/calendar");
  await page.getByRole("button", { name: "Telafi planla", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Telafi planla" });
  await dialog.getByLabel("Öğrenci").selectOption("student-1");
  await expect(dialog.getByText("Öğrenci yine de geliyor mu?")).toBeVisible();
  await dialog.getByRole("button", { name: "İptali geri al" }).click();
  await dialog.getByRole("button", { name: "Dersi geri koy", exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(restores).toHaveLength(1);
});

test("the details of a cancelled lesson can put it back", async ({ page }) => {
  const { restores } = await mockApi(page);
  await page.goto("/dashboard/calendar?lesson=lesson-1");
  const dialog = page.getByRole("dialog", { name: "Ders detayları" });
  await dialog.getByRole("button", { name: "Dersi geri koy" }).click();
  await dialog.getByRole("button", { name: "Dersi geri koy", exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(restores).toHaveLength(1);
});

test("a teacher cannot put back a lesson of an earlier day but an admin can", async ({ page }) => {
  const start = new Date();
  start.setDate(start.getDate() - 1);
  start.setHours(15, 0, 0, 0);
  await mockApi(page, { start });
  await page.goto("/dashboard/calendar?lesson=lesson-1");
  const dialog = page.getByRole("dialog", { name: "Ders detayları" });
  await expect(dialog.getByText("İptal edildi")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Dersi geri koy" })).toHaveCount(0);

  await page.unrouteAll({ behavior: "ignoreErrors" });
  await mockApi(page, { start, role: "Admin" });
  await page.reload();
  await expect(dialog.getByRole("button", { name: "Dersi geri koy" })).toBeVisible();
});
