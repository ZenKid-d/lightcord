import { expect, test } from "@playwright/test";

/** План §3.2 `realtime.spec.ts` (S4): два контекста, ≤1 с без перезагрузки. */
test.describe("realtime text", () => {
  test("сообщение от A появляется у B за ≤1 с; реакция, редактирование, удаление видны обоим", async ({ browser }) => {
    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    const a = await ctxA.newPage();
    const b = await ctxB.newPage();

    // Предполагается предсозданный стек (см. README «Тестирование»):
    // E2E_USER_A / E2E_USER_B — логины уже одобренных пользователей,
    // E2E_SERVER_ID / E2E_CHANNEL_ID — канал, доступный обоим.
    const loginA = process.env.E2E_USER_A ?? "alice@example.test";
    const loginB = process.env.E2E_USER_B ?? "bob@example.test";
    const password = process.env.E2E_PASSWORD ?? "e2e-password-1";
    const channelId = process.env.E2E_CHANNEL_ID ?? "";

    async function login(page: typeof a, login: string) {
      await page.goto("/");
      await page.getByRole("link", { name: "Вход" }).click();
      await page.getByLabel(/ник|почт/i).fill(login);
      await page.getByLabel(/пароль/i).fill(password);
      await page.getByRole("button", { name: "Войти" }).click();
      await expect(page.getByLabel(/сообщение|написать/i).first()).toBeVisible();
    }

    await login(a, loginA);
    await login(b, loginB);
    if (channelId) {
      await a.goto(`/channels/${channelId}`);
      await b.goto(`/channels/${channelId}`);
    }

    const text = `realtime-${Date.now()}`;
    const t0 = Date.now();
    await a.getByLabel(/сообщение|написать/i).fill(text);
    await a.keyboard.press("Enter");
    await expect(b.getByText(text)).toBeVisible({ timeout: 1000 });
    expect(Date.now() - t0).toBeLessThanOrEqual(1500);

    // Реакция синхронизируется.
    await b.getByText(text).hover();
    await b.getByRole("button", { name: /👍|реакци/i }).first().click();
    await expect(a.getByText(/👍/).first()).toBeVisible({ timeout: 2000 });

    // Редактирование видно обоим.
    const edited = `${text}-edited`;
    await a.getByText(text).hover();
    await a.getByRole("button", { name: /редактировать/i }).first().click();
    await a.getByLabel(/сообщение|написать/i).fill(edited);
    await a.keyboard.press("Enter");
    await expect(b.getByText(edited)).toBeVisible({ timeout: 2000 });

    // Удаление видно обоим.
    await a.getByText(edited).hover();
    await a.getByRole("button", { name: /удалить/i }).first().click();
    await a.getByRole("button", { name: /удалить|подтвердить/i }).last().click();
    await expect(b.getByText(edited)).toBeHidden({ timeout: 2000 });

    await ctxA.close();
    await ctxB.close();
  });
});
