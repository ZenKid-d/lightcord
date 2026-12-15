import { expect, test } from "@playwright/test";

/** План §3.2 `no-webgl.spec.ts`: при отключённом WebGL2 лейаут не ломается (CSS fallback библиотеки). */
test.describe("no-webgl", () => {
  test("GlassButton рендерится в CSS-fallback, консоль без ошибок", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "no-webgl", "только no-webgl проект");
    const errors: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });
    page.on("pageerror", (e) => errors.push(e.message));

    await page.goto("/");
    // Главная/гостевой экран содержит хоть одну стеклянную кнопку.
    await expect(page.getByRole("button").first()).toBeVisible();
    await expect(page.getByRole("link", { name: /войти|вход/i }).first()).toBeVisible();
    expect(errors, `консольные ошибки: ${errors.join("; ")}`).toHaveLength(0);
  });
});
