import { expect, test, type Page } from "@playwright/test";

// docs/10-decisions.md AW11: veli portalı başlamış dersi listeden düşürüyor, telafi hakkını bir gün
// uzun gösteriyor, kuruşu yuvarlıyor ve yüklenemeyen aidatı "Henüz aidat yok" diye yazıyordu.
// Sunucu sahtelenir; tarayıcı bilerek New York saatindedir - ders saati yine okulun saati olmalı.
test.use({ timezoneId: "America/New_York", locale: "tr-TR", viewport: { width: 390, height: 844 } });

const NOW = new Date("2026-12-16T13:10:00Z"); // İstanbul 16:10

async function mockPortal(page: Page, { billingFails = false } = {}) {
  const posted: string[] = [];
  const requests: Record<string, unknown>[] = [];
  const lesson = (id: string, startAt: string, endAt: string, status = "Normal") => ({
    id, startAt, endAt, status, instrumentName: "Piyano", teacherName: "Ayşe Öğretmen", rsvpResponse: "Unknown",
  });
  await page.clock.setFixedTime(NOW);
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    const json = (body: unknown) => route.fulfill({ json: body });
    if (url.pathname === "/api/guardian/me")
      return json({ id: "guardian-1", firstName: "Zeynep", lastName: "Veli", phoneNumber: "+905320000000", canSetPasswordWithCode: false });
    if (url.pathname === "/api/guardian/me/students")
      return json([{ studentId: "student-1", firstName: "Ada", lastName: "Veli", instrumentName: "Piyano", teacherName: "Ayşe Öğretmen" }]);
    if (url.pathname === "/api/guardian/me/students/student-1/calendar") {
      const lessons = [
        lesson("finished", "2026-12-16T10:00:00Z", "2026-12-16T10:45:00Z"),
        lesson("running", "2026-12-16T13:00:00Z", "2026-12-16T13:45:00Z"),
        // İstanbul'da 23 Aralık 00:30; New York'ta hâlâ 22 Aralık.
        lesson("late", "2026-12-22T21:30:00Z", "2026-12-22T22:15:00Z"),
      ];
      const from = url.searchParams.get("from")!;
      return json(lessons.filter((item) => new Date(item.startAt) >= new Date(from)));
    }
    if (url.pathname === "/api/guardian/me/billing") {
      if (billingFails) return route.fulfill({ status: 500, json: { title: "Hata" } });
      return json({
        enrollments: [{
          enrollmentId: "enrollment-1", studentId: "student-1", studentName: "Ada Veli", instrumentName: "Piyano", teacherName: "Ayşe Öğretmen",
          card: { number: 2, filled: 1, state: "Unpaid", unpaidAmount: 3252.5, currency: "TRY", dueDate: "2026-12-20" },
          receivables: [
            { id: "r2", period: "D002", amount: 4252.5, currency: "TRY", dueDate: "2026-12-20", status: "Partial", totalPaid: 1000, prepayPlanMonths: null },
            { id: "r1", period: "D001", amount: 4252.5, currency: "TRY", dueDate: "2026-11-20", status: "Paid", totalPaid: 4252.5, prepayPlanMonths: null },
          ],
        }],
        // Hariç sınır: 7 Ocak 00:00 (İstanbul). Son kullanılabilir gün 6 Ocak.
        makeupCredits: [
          { id: "credit-1", studentId: "student-1", earnedReason: "Excused", earnedAt: "2026-12-16T09:00:00Z", expiresAt: "2027-01-06T21:00:00Z" },
          ...(requests.some((item) => item.kind === "Cancel" && item.status === "Approved")
            ? [{ id: "credit-2", studentId: "student-1", earnedReason: "GuardianCancelled24H", earnedAt: "2026-12-16T13:00:00Z", expiresAt: "2027-02-14T21:00:00Z" }]
            : []),
        ],
        virtualIban: null,
      });
    }
    if (url.pathname === "/api/guardian/me/lesson-requests") return json({ noticeHours: 24, requests });
    if (url.pathname.endsWith("/withdraw")) {
      // Veli telafi talebinden vazgeçerken okul da iptali onaylamış olsun.
      for (const item of requests) item.status = item.kind === "Cancel" ? "Approved" : "Withdrawn";
      return json({});
    }
    if (url.pathname.endsWith("/slots"))
      return json({ teacherName: "Ayşe Öğretmen", instrumentName: "Piyano", durationMinutes: 45, schoolPlans: false, slots: ["2026-12-18T21:30:00Z", "2026-12-21T12:00:00Z"] });
    if (url.pathname.endsWith("/cancel-request") || url.pathname.endsWith("/request")) {
      const cancel = url.pathname.endsWith("/cancel-request");
      const startAt = cancel ? "2026-12-22T21:30:00Z" : (route.request().postDataJSON() as { startAt: string }).startAt;
      posted.push(`${url.pathname} ${startAt}`);
      requests.push({
        id: `request-${requests.length}`, studentId: "student-1", kind: cancel ? "Cancel" : "Makeup", lessonId: cancel ? "late" : null,
        makeupCreditId: cancel ? null : "credit-1", startAt, endAt: startAt, teacherName: "Ayşe Öğretmen", instrumentName: "Piyano",
        earnsMakeupCredit: cancel ? true : null, note: null, status: "Pending", decisionNote: null, createdAt: NOW.toISOString(), resolvedAt: null,
      });
      return route.fulfill({ status: 201, json: requests.at(-1) });
    }
    if (url.pathname.endsWith("/rsvp")) posted.push(url.pathname);
    if (url.pathname.endsWith("/progress")) return json({ studentId: "student-1", presentCount: 0, absentCount: 0, excusedCount: 0, entries: [] });
    if (url.pathname.endsWith("/practice-journal")) return json({ entries: [], totalMinutes: 0, badges: [] });
    return json([]);
  });
  return posted;
}

test("a lesson in progress stays visible at school time without attendance buttons", async ({ page }) => {
  await mockPortal(page);
  await page.goto("/parent");

  await expect(page.getByText("Şu anki ders", { exact: true })).toBeVisible();
  await expect(page.getByText("16:00 – 16:45")).toBeVisible();
  await expect(page.getByText("Ders başladı.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Geliyorum" })).toHaveCount(0);

  await page.getByRole("button", { name: "Takvim", exact: true }).click();
  await expect(page.getByRole("heading", { name: /Bugün/ })).toBeVisible();
  await expect(page.getByText("13:00", { exact: true })).toHaveCount(0); // biten ders
  await expect(page.getByRole("heading", { name: /23 Aralık/ })).toBeVisible();
  await expect(page.getByText("00:30", { exact: true })).toBeVisible();
});

test("the debt shows the remaining amount to the kuruş and the last usable makeup day", async ({ page }) => {
  await mockPortal(page);
  await page.goto("/parent");
  await expect(page.getByText("Son gün 6 Ocak")).toBeVisible();

  await page.getByRole("button", { name: "Ödeme ayrıntılarını aç" }).click();
  await expect(page.getByText("₺3.252,50").first()).toBeVisible();
  await expect(page.getByText("₺4.252,50")).toBeVisible();
  const card = page.getByRole("region", { name: "Piyano ders kartı" });
  await expect(card.getByText("2. kart")).toBeVisible();
  await expect(card.getByRole("img", { name: "Bu kartta 1/4 ders" })).toBeVisible();
  await expect(card.getByText("Ödenmedi")).toBeVisible();
  await expect(card.getByText("vade 20/12")).toBeVisible();
  await expect(page.getByText("Son gün 6 Ocak")).toBeVisible();
});

test("a billing request that fails is not shown as no debt", async ({ page }) => {
  await mockPortal(page, { billingFails: true });
  await page.goto("/parent");
  await expect(page.getByText("Yüklenemedi").first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Henüz aidat yok")).toHaveCount(0);
  await expect(page.getByText("Kullanılabilir hak yok")).toHaveCount(0);
});

// docs/10-decisions.md BI: talep göndermek dersi değiştirmez; bekleyen talep dersin üstünde görünür.
test("a guardian asks to cancel a lesson and picks a makeup time in school hours", async ({ page }) => {
  const posted = await mockPortal(page);
  await page.goto("/parent");
  await expect(page.getByText("Son gün 6 Ocak")).toBeVisible();
  // Başlamış ders için iptal istenemez.
  await expect(page.getByRole("button", { name: "Dersin iptalini iste" })).toHaveCount(0);

  await page.getByRole("button", { name: "Telafi dersi için saat seç" }).click();
  const makeup = page.getByRole("dialog", { name: "Telafi saati seçin" });
  await expect(makeup.getByRole("button", { name: "Önce saat seçin" })).toBeDisabled();
  // New York'ta hâlâ 18 Aralık; okulda 19 Aralık 00:30.
  await expect(makeup.getByRole("radio", { name: "00:30" })).toBeVisible();
  await makeup.getByLabel("Gün").selectOption({ label: "21 Aralık Pazartesi" });
  await makeup.getByRole("radio", { name: "15:00" }).click();
  await makeup.getByRole("button", { name: "Telafi talebi gönder" }).click();
  await expect(makeup).toHaveCount(0);
  await expect(page.getByText("Yanıt bekleniyor")).toBeVisible();

  await page.getByRole("button", { name: "Takvim", exact: true }).click();
  await page.getByRole("button", { name: /23 Aralık.*dersinin iptalini iste/ }).click();
  const cancel = page.getByRole("dialog", { name: "Dersin iptalini isteyin" });
  await expect(cancel.getByText("Okul onaylarsa bu ders için telafi hakkınız olur.")).toBeVisible();
  await cancel.getByRole("button", { name: "İptal talebi gönder" }).click();
  await expect(page.getByText("İptal istendi")).toBeVisible();
  await expect(page.getByText("00:30", { exact: true })).toBeVisible();
  expect(posted).toEqual([
    "/api/guardian/me/makeup-credits/credit-1/request 2026-12-21T12:00:00Z",
    "/api/guardian/me/lessons/late/cancel-request 2026-12-22T21:30:00Z",
  ]);

  // Okul yanıtlayınca takvim ve telafi hakkı sayfa yenilenmeden değişir.
  // Klavyeyle: geliştirme sunucusunda Next'in "N" düğmesi bu sekmenin üstünü örter.
  await page.getByRole("button", { name: "Ana Sayfa", exact: true }).press("Enter");
  await expect(page.getByText("1 ders", { exact: true })).toBeVisible();
  await page.getByRole("listitem").filter({ hasText: "Telafi dersi" }).getByRole("button", { name: "Vazgeç" }).click();
  await expect(page.getByText("Onaylandı", { exact: true })).toBeVisible();
  await expect(page.getByText("2 ders", { exact: true })).toBeVisible();
});
