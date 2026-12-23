import { expect, test, type Page } from "@playwright/test";

// BF: Ayarlar satır satır. Formlar kapalı başlar, istenince yerinde açılır, aynı anda tek form
// açıktır; bildirim anahtarları bu sayfadadır.
async function mockApi(page: Page, me: Record<string, unknown> = {}) {
  const sent: unknown[] = [];
  const preferences = {
    phoneNumber: "+905551234567",
    phoneEditable: true,
    topics: [{ topic: "LessonChanges", whatsApp: true, email: true, emailAvailable: true }],
  };
  await page.route(/\/api\//, async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/auth/me") {
      return route.fulfill({ json: { id: "u1", email: "admin@test.local", role: "Admin", mustChangePassword: false, teacherId: null, instrumentIds: [], displayName: null, name: "Deniz Yönetici", ...me } });
    }
    if (path === "/api/me/notification-preferences") {
      if (route.request().method() !== "GET") {
        const body = route.request().postDataJSON();
        sent.push(body);
        if (body.topics) preferences.topics = body.topics.map((topic: object) => ({ ...topic, emailAvailable: true }));
      }
      return route.fulfill({ json: preferences });
    }
    if (path === "/api/bug-reports/awaiting-me" || path === "/api/instrument-maintenance-settings") return route.fulfill({ json: [] });
    return route.fulfill({ status: 404, json: { title: "yok" } });
  });
  return sent;
}

test("settings forms stay closed until asked and only one is open at a time", async ({ page }) => {
  await mockApi(page);
  await page.goto("/dashboard/settings");
  await expect(page.getByRole("heading", { level: 1, name: "Ayarlar" })).toBeVisible();
  await expect(page.getByLabel("Mevcut şifre")).toHaveCount(0);

  await page.getByRole("button", { name: "Adı değiştir" }).click();
  await expect(page.getByLabel("Sana nasıl seslenelim?")).toBeFocused();
  await page.getByRole("button", { name: "Değiştir", exact: true }).first().click();
  await expect(page.getByLabel("Mevcut şifre")).toBeVisible();
  await expect(page.getByLabel("Sana nasıl seslenelim?")).toHaveCount(0);
});

test("notification switches save from the settings page and the old address leads there", async ({ page }) => {
  const sent = await mockApi(page);
  await page.goto("/dashboard/my-notifications");
  await expect(page).toHaveURL(/\/dashboard\/settings/);
  const email = page.getByRole("switch", { name: "Ders değişiklikleri: E-posta" });
  await email.click();
  await expect(email).toHaveAttribute("aria-checked", "false");
  expect(sent).toEqual([{ topics: [{ topic: "LessonChanges", whatsApp: true, email: false }] }]);
});

test("a temporary password shows the password form first", async ({ page }) => {
  await mockApi(page, { mustChangePassword: true });
  await page.goto("/dashboard/settings?changePassword=1");
  await expect(page.getByRole("heading", { name: "Kalıcı şifreni belirle" })).toBeVisible();
  await expect(page.getByLabel("Mevcut şifre")).toHaveCount(1);
});
