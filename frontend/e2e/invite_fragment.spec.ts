import { expect, test } from "@playwright/test";

/**
 * План §3.2/4.12 `invite_fragment.spec.ts`:
 * открытие /#/invite/<token> без сессии → fragment очищен → логин →
 * возврат на /join → preview → вход; sessionStorage очищен после join.
 */
test.describe("invite fragment", () => {
  test("fragment читается до роутера, очищается из URL и storage", async ({ page }) => {
    const token = process.env.E2E_INVITE_TOKEN ?? "e2e-invite-token";
    await page.goto(`/#/invite/${token}`);

    // Fragment мгновенно убирается из адресной строки (replaceState, N-A5).
    await expect.poll(() => page.url()).not.toContain("#/invite/");
    // Токен временно лежит только в sessionStorage до логина.
    const stored = await page.evaluate(() => sessionStorage.getItem("pendingInvite"));
    expect(stored).toBe(token);

    // Без сессии: логин, затем возврат на /join.
    await page.getByRole("link", { name: "Вход" }).click();
    await page.getByLabel(/ник|почт/i).fill(process.env.E2E_USER_A ?? "alice@example.test");
    await page.getByLabel(/пароль/i).fill(process.env.E2E_PASSWORD ?? "e2e-password-1");
    await page.getByRole("button", { name: "Войти" }).click();

    await expect(page).toHaveURL(/\/join/);
    await page.getByRole("button", { name: /присоединиться|войти на сервер/i }).click();
    await expect.poll(async () => page.evaluate(() => sessionStorage.getItem("pendingInvite"))).toBeNull();
  });
});
