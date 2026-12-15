import { expect, test } from "@playwright/test";

/** План §3.2 `i18n.spec.ts`: html[lang=ru], тёмная тема по умолчанию. */
test.describe("i18n", () => {
  test("lang=ru и тёмная тема на первой загрузке", async ({ page }) => {
    await page.goto("/");
    const lang = await page.locator("html").getAttribute("lang");
    expect(lang).toBe("ru");
    const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    // Тёмный фон (не белый): проверяем, что это не (255,255,255).
    expect(bg).not.toBe("rgb(255, 255, 255)");
    const scheme = await page.evaluate(
      () => getComputedStyle(document.documentElement).colorScheme,
    );
    expect(["dark", "light dark"].some((s) => scheme.includes(s))).toBeTruthy();
  });
});
