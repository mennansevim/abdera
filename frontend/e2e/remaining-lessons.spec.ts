import { expect, test, type Page } from "@playwright/test";

// BE: Bugün ekranında hafta özetinin altında bugünün kalan dersleri durur. Saat sabittir ki
// "bitti / şu an / sırada" ayrımı testin koştuğu saate bağlı olmasın.
const NOW = "2026-12-23T16:10:00+03:00";
test.use({ timezoneId: "Europe/Istanbul" });

function lesson(id: string, time: string, studentName: string, extra: Record<string, unknown> = {}) {
  const startAt = new Date(`2026-12-23T${time}:00+03:00`);
  return {
    id, lessonSeriesId: null, startAt: startAt.toISOString(), endAt: new Date(startAt.getTime() + 45 * 60000).toISOString(),
    status: "Normal", studentId: `s-${id}`, studentName, teacherId: "t-1", teacherName: "Selin Demir",
    instrumentId: "i-1", instrumentName: "Piyano", rsvpResponse: "Unknown", ...extra,
  };
}

async function openDashboard(page: Page, lessons: unknown[]) {
  await page.clock.setFixedTime(new Date(NOW));
  await page.route("**/api/**", async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === "/api/auth/me") return route.fulfill({ json: { id: "user-1", email: "admin@example.com", role: "Admin", mustChangePassword: false, teacherId: null, instrumentIds: [] } });
    if (pathname === "/api/me/notifications") return route.fulfill({ json: { items: [], unreadCount: 0 } });
    if (pathname === "/api/notifications") return route.fulfill({ json: { items: [], totalCount: 0 } });
    if (pathname === "/api/dashboard/today") return route.fulfill({ json: { upcomingBirthdays: [] } });
    if (pathname === "/api/calendar") return route.fulfill({ json: lessons });
    if (pathname.startsWith("/api/bank")) return route.fulfill({ json: { items: [], totalCount: 0 } });
    if (pathname.startsWith("/api/system") || pathname.startsWith("/api/ops")) return route.fulfill({ json: { level: "Healthy" } });
    return route.fulfill({ json: [] });
  });
  await page.goto("/dashboard");
  return page.locator("section").filter({ has: page.getByRole("heading", { name: "Bugün kalan dersler" }) });
}

test("the home screen lists what is left of today with the parents' replies", async ({ page }) => {
  const group = { lessonGroupId: "g-1", lessonGroupName: "Resim Çarşamba", instrumentName: "Resim" };
  const card = await openDashboard(page, [
    lesson("late", "17:30", "Elif Sarı", { rsvpResponse: "AttendingLate" }),
    lesson("done", "14:00", "Biten Ders", { status: "Completed" }),
    lesson("past", "15:00", "Geçen Ders"),
    lesson("cancelled", "18:00", "İptal Ders", { status: "Cancelled" }),
    lesson("moved", "18:00", "Taşınan Ders", { status: "Rescheduled" }),
    lesson("ongoing", "16:00", "Defne Kaya", { rsvpResponse: "Attending" }),
    lesson("absent", "16:45", "Kerem Tan", { rsvpResponse: "NotAttending" }),
    lesson("g1", "18:15", "Mina Ak", { ...group, rsvpResponse: "Attending" }),
    lesson("g2", "18:15", "Arda Er", { ...group, rsvpResponse: "NotAttending" }),
    lesson("silent", "19:15", "Can Ay"),
  ]);

  await expect(card.getByText("6 ders kaldı · 2 bitti · 2 gelemiyor · 1 gecikecek")).toBeVisible();
  const rows = card.getByRole("listitem");
  await expect(rows).toHaveCount(5);
  await expect(rows.nth(0)).toContainText(/16:00.*Şu an.*Defne Kaya.*Geliyor/);
  await expect(rows.nth(1)).toContainText(/Kerem Tan.*Gelemiyor/);
  await expect(rows.nth(2)).toContainText(/Elif Sarı.*Gecikecek/);
  await expect(rows.nth(3)).toContainText(/Resim Çarşamba.*2 öğrenci.*1 gelemiyor.*1 geliyor/);
  await expect(rows.nth(4)).toContainText(/Can Ay.*Yanıt yok/);
  await expect(rows.nth(1).getByRole("link")).toHaveAttribute("href", "/dashboard/calendar?lesson=absent");
  if (process.env.E2E_SHOT) {
    await page.screenshot({ path: `${process.env.E2E_SHOT}-desktop.png` });
    await page.setViewportSize({ width: 375, height: 812 });
    await card.scrollIntoViewIfNeeded();
    await card.screenshot({ path: `${process.env.E2E_SHOT}-mobile.png` });
  }
});

test("a long day is folded and a finished day says so", async ({ page }) => {
  const long = Array.from({ length: 10 }, (_, index) => lesson(`l-${index}`, `17:${String(index * 5).padStart(2, "0")}`, `Öğrenci ${index}`));
  const card = await openDashboard(page, long);
  await expect(card.getByRole("listitem")).toHaveCount(8);
  await card.getByRole("button", { name: "2 satır daha göster" }).click();
  await expect(card.getByRole("listitem")).toHaveCount(10);

  await page.unrouteAll({ behavior: "ignoreErrors" });
  const finished = await openDashboard(page, [lesson("done", "14:00", "Biten Ders", { status: "Completed" })]);
  await expect(finished.getByText("Bugünün dersleri bitti · 1 ders")).toBeVisible();
});
