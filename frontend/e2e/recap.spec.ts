import { expect, test, type Page } from "@playwright/test";

// Yıl özeti (docs/10-decisions.md BL). Sunucu ve kare görseli sahtelenir; kareyi çizen rota ayrıca gerçek veriyle denenir.
test.use({ locale: "tr-TR", viewport: { width: 1280, height: 900 } });

const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const period = { key: "2026", from: "2026-01-01", to: "2026-12-31", inProgress: false };
const STUDENT = {
  period, studentId: "student-1", firstName: "Ada", lessons: 32, minutes: 1440, minutesPartial: false, weekdays: [0, 30, 0, 2, 0, 0, 0],
  topTime: "17:00", longestStreak: 9, excellent: 3, pieceCount: 1, pieces: ["Menuet"], shows: [], branches: ["Piyano"],
};
const SCHOOL = {
  period, students: 120, sessions: 2400, attendances: 2600, minutes: 118800, minutesPartial: false, newStudents: 40,
  weekdays: [400, 500, 300, 300, 400, 500, 0], topTime: "17:00", branches: [{ name: "Piyano", count: 60 }, { name: "Gitar", count: 30 }], shows: 1, performers: 45,
};

async function mock(page: Page, routes: Record<string, unknown>) {
  const images: URL[] = [];
  await page.route("**/recap-image?**", (route) => {
    images.push(new URL(route.request().url()));
    return route.fulfill({ contentType: "image/png", body: PIXEL });
  });
  await page.route("**/api/**", (route) => {
    const { pathname } = new URL(route.request().url());
    // Menüdeki uyarı noktaları sayfalı liste bekler.
    const paged = /\/(banking|bank|notifications)/.test(pathname) ? { items: [], totalCount: 0, page: 1, pageSize: 1, totalPages: 0 } : [];
    return route.fulfill({ json: routes[pathname] ?? paged });
  });
  return images;
}

test("yönetici özeti görür, dönemi velilere açar ve kaldırır", async ({ page }) => {
  const access = { period: null as string | null };
  await mock(page, { "/api/auth/me": { id: "admin-1", email: "admin@test.local", role: "Admin", mustChangePassword: false }, "/api/recap/school": SCHOOL });
  await page.route("**/api/recap/guardian-period", (route) => {
    if (route.request().method() === "PUT") access.period = (route.request().postDataJSON() as { period: string | null }).period;
    return route.fulfill({ json: access });
  });
  await page.goto("/dashboard/recap");
  await page.getByLabel("Dönem").selectOption("2026");
  await expect(page.getByRole("img", { name: "Kapak karesi" })).toBeVisible();
  await page.getByRole("button", { name: "Velilere aç" }).click();
  await expect(page.getByText("2026 yılı açık", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Velilerden kaldır" }).click();
  await expect(page.getByRole("button", { name: "Velilere aç" })).toBeVisible();
});

const PARENT = {
  "/api/guardian/me": { id: "guardian-1", firstName: "Zeynep", lastName: "Veli", phoneNumber: "+905320000000", canSetPasswordWithCode: false },
  "/api/guardian/me/students": [{ studentId: "student-1", firstName: "Ada", lastName: "Veli", instrumentName: "Piyano", teacherName: "Ayşe Öğretmen" }],
  "/api/guardian/me/billing": { enrollments: [], makeupCredits: [], virtualIban: null },
  "/api/guardian/me/lesson-requests": { noticeHours: 24, requests: [] },
  "/api/guardian/me/students/student-1/recap": STUDENT,
};

test.describe("veli portalı", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("okul açınca veli kareleri izler ve indirir", async ({ page }) => {
    const images = await mock(page, { ...PARENT, "/api/guardian/me/recap": { period: "2026", studentIds: ["student-1"] } });
    await page.goto("/parent");
    await page.getByRole("button", { name: /2026 yılı özeti/ }).click();
    await expect(page.getByRole("img", { name: "Kapak karesi" })).toBeVisible();
    await page.getByRole("button", { name: "Sonraki kare" }).click();
    await expect(page.getByRole("img", { name: "Ders karesi" })).toBeVisible();
    await page.getByRole("button", { name: "Sahne", exact: true }).click();
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Bu kareyi indir" }).click();
    expect((await download).suggestedFilename()).toBe("yil-ozeti-2026-ders.png");
    expect(images.every((url) => url.searchParams.get("for") === "guardian" && url.searchParams.get("student") === "student-1")).toBe(true);
    expect(images.at(-1)!.searchParams.get("template")).toBe("sahne");
  });

  test("okul açmadıysa ya da çocuğun dersi yoksa kart çıkmaz", async ({ page }) => {
    await mock(page, { ...PARENT, "/api/guardian/me/recap": { period: "2026", studentIds: ["başka"] } });
    await page.goto("/parent");
    await expect(page.getByText("Telafi hakkı")).toBeVisible();
    await expect(page.getByRole("button", { name: /özeti/ })).toHaveCount(0);
  });
});
