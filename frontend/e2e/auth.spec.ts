import { expect, test } from "@playwright/test";

/**
 *План §3.2 `auth.spec.ts`: регистрация → экран ожидания (submitted_at);
 * владелец одобряет в админке → пользователь логинится.
 * Требует запущенного бэкенда (S2) — до его готовности тесты падают по делу.
 */
test.describe("auth", () => {
  const stamp = Date.now();
  const user = {
    nickname: `e2e_${stamp}`,
    email: `e2e_${stamp}@example.test`,
    password: "e2e-password-1",
  };

  test("регистрация показывает ожидание с датой; после одобрения вход разрешён", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("link", { name: "Регистрация" }).click();
    await page.getByLabel(/ник/i).fill(user.nickname);
    await page.getByLabel(/почт/i).fill(user.email);
    await page.getByLabel(/пароль/i).fill(user.password);
    await page.getByRole("button", { name: "Отправить заявку" }).click();
    // Экран ожидания показывает submitted_at из ответа логина/регистрации (4.11).
    await expect(page.getByText(/ожидание одобрения|заявка отправлена/i)).toBeVisible();
    await expect(page.getByText(/\d{2}\.\d{2}\.\d{4}/)).toBeVisible();

    // Вход до одобрения: 403 account_pending → экран ожидания, не 401.
    await page.goto("/");
    await page.getByRole("link", { name: "Вход" }).click();
    await page.getByLabel(/ник|почт/i).fill(user.nickname);
    await page.getByLabel(/пароль/i).fill(user.password);
    await page.getByRole("button", { name: "Войти" }).click();
    await expect(page.getByText(/ожидание одобрения/i)).toBeVisible();

    // Владелец одобряет заявку (отдельная сессия/браузер в рабочем прогоне).
    const ownerCtx = await page.context().browser()!.newContext();
    const ownerPage = await ownerCtx.newPage();
    const ownerEmail = process.env.E2E_OWNER_EMAIL ?? "owner@example.test";
    const ownerPassword = process.env.E2E_OWNER_PASSWORD ?? "owner-password-1";
    await ownerPage.goto("/");
    await ownerPage.getByRole("link", { name: "Вход" }).click();
    await ownerPage.getByLabel(/ник|почт/i).fill(ownerEmail);
    await ownerPage.getByLabel(/пароль/i).fill(ownerPassword);
    await ownerPage.getByRole("button", { name: "Войти" }).click();
    await ownerPage.goto("/admin/applications");
    await ownerPage.getByText(user.nickname).scrollIntoViewIfNeeded();
    await ownerPage.getByRole("button", { name: "Одобрить" }).first().click();
    await expect(ownerPage.getByText(/одобрен/i)).toBeVisible();
    await ownerCtx.close();

    // Пользователь теперь входит успешно.
    await page.goto("/");
    await page.getByRole("link", { name: "Вход" }).click();
    await page.getByLabel(/ник|почт/i).fill(user.nickname);
    await page.getByLabel(/пароль/i).fill(user.password);
    await page.getByRole("button", { name: "Войти" }).click();
    await expect(page.getByText(user.nickname)).toBeVisible();
  });
});
