import { expect, test } from "@playwright/test";

/** План §3.2 `layout.spec.ts` (S6): desktop панели; mobile drawer + нижняя навигация. */
test.describe("layout", () => {
  test("desktop: rail, channels, chat, members видны", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-chromium", "только desktop-проект");
    await page.goto("/");
    await page.getByRole("link", { name: "Вход" }).click();
    await page.getByLabel(/ник|почт/i).fill(process.env.E2E_USER_A ?? "alice@example.test");
    await page.getByLabel(/пароль/i).fill(process.env.E2E_PASSWORD ?? "e2e-password-1");
    await page.getByRole("button", { name: "Войти" }).click();
    await expect(page.getByTestId("server-rail")).toBeVisible();
    await expect(page.getByTestId("channel-list")).toBeVisible();
    await expect(page.getByTestId("chat-area")).toBeVisible();
    await expect(page.getByTestId("members-panel")).toBeVisible();
  });

  test("mobile: members в drawer, нижняя навигация, без горизонтального скролла", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === "desktop-chromium", "только mobile-проекты");
    await page.goto("/");
    await page.getByRole("link", { name: "Вход" }).click();
    await page.getByLabel(/ник|почт/i).fill(process.env.E2E_USER_A ?? "alice@example.test");
    await page.getByLabel(/пароль/i).fill(process.env.E2E_PASSWORD ?? "e2e-password-1");
    await page.getByRole("button", { name: "Войти" }).click();
    await expect(page.getByTestId("mobile-nav")).toBeVisible();
    // Участники скрыты за drawer до явного открытия.
    await expect(page.getByTestId("members-panel")).toBeHidden();
    await page.getByRole("button", { name: /участники|люди/i }).click();
    await expect(page.getByTestId("members-panel")).toBeVisible();
    const noOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    );
    expect(noOverflow).toBeTruthy();
  });
});
