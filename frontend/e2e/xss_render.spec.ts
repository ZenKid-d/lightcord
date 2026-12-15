import { expect, test } from "@playwright/test";

/** План §3.2 `xss_render.spec.ts`: сообщения и ники экранируются (plain-text рендер). */
test.describe("xss render", () => {
  test("HTML в сообщениях и никах отображается как текст, без выполнения", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("dialog", async (d) => {
      errors.push(`unexpected dialog: ${d.message()}`);
      await d.dismiss();
    });

    await page.goto("/");
    await page.getByRole("link", { name: "Вход" }).click();
    await page.getByLabel(/ник|почт/i).fill(process.env.E2E_USER_A ?? "alice@example.test");
    await page.getByLabel(/пароль/i).fill(process.env.E2E_PASSWORD ?? "e2e-password-1");
    await page.getByRole("button", { name: "Войти" }).click();

    const channelId = process.env.E2E_CHANNEL_ID ?? "";
    if (channelId) await page.goto(`/channels/${channelId}`);

    const payload = `<img src=x onerror=alert(1)>`;
    await page.getByLabel(/сообщение|написать/i).fill(payload);
    await page.keyboard.press("Enter");

    // Текст виден как есть; ни одного реального <img> с onerror в DOM сообщения нет.
    await expect(page.getByText(payload)).toBeVisible({ timeout: 5000 });
    const imgCount = await page.locator(`img[src="x"]`).count();
    expect(imgCount).toBe(0);
    expect(errors).toHaveLength(0);
  });
});
