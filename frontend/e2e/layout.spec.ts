import { expect, test, type Page } from "@playwright/test";

// / без сессии показывает экран входа; после входа shell открывается заново.
// Ждём фактический переход: клик по кнопке не значит, что ответ входа уже обработан.
async function signIn(page: Page) {
  await page.goto("/");
  await page.getByLabel(/ник|почт/i).fill(process.env.E2E_USER_A ?? "alice@example.test");
  await page.getByLabel(/пароль/i).fill(process.env.E2E_PASSWORD ?? "e2e-password-1");
  await page.getByRole("button", { name: "Войти" }).click();
  await page.waitForURL((url) => url.pathname !== "/login", { timeout: 15_000 });
}

/** План §3.2 `layout.spec.ts` (S6): desktop панели; mobile drawer + нижняя навигация. */
test.describe("layout", () => {
  test("desktop: rail, channels, chat, members видны", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-chromium", "только desktop-проект");
    await signIn(page);
    await expect(page.getByTestId("server-rail")).toBeVisible();
    await expect(page.getByTestId("channel-list")).toBeVisible();
    await expect(page.getByTestId("chat-area")).toBeVisible();
    await expect(page.getByTestId("members-panel")).toBeVisible();
  });

  test("mobile: members в drawer, нижняя навигация, без горизонтального скролла", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === "desktop-chromium", "только mobile-проекты");
    await signIn(page);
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

  // Регрессия: внутренние панели /profile (сегмент-контрол, Switch) и карточка
  // /admin/applications вылезали за 390px. Проверяем не только scrollWidth
  // (overflow-x: clip его скрывает), но и фактические границы элементов.
  for (const path of ["/profile", "/admin/applications"]) {
    test(`mobile: ${path} без элементов за краем экрана`, async ({ page }, testInfo) => {
      test.skip(testInfo.project.name === "desktop-chromium", "только mobile-проекты");
      await signIn(page);
      await page.goto(path);
      await expect(page.locator("main")).toBeVisible();
      const overflowing = await page.evaluate(() => {
        // Glass canvases and marquee strips are drawn wider than their control on
        // purpose and clipped by an ancestor - only unclipped overflow is a bug.
        const clipped = (el: Element) => {
          for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
            const ox = getComputedStyle(p).overflowX;
            if (ox === "hidden" || ox === "clip") return true;
          }
          return false;
        };
        return [...document.querySelectorAll("body *")]
          .filter((el) => {
            if (el.tagName === "CANVAS") return false;
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.right > window.innerWidth + 0.5 && !clipped(el);
          })
          .map((el) => `${el.tagName}.${String(el.className).slice(0, 40)} right=${Math.round(el.getBoundingClientRect().right)}`);
      });
      expect(overflowing).toEqual([]);
    });
  }
});
