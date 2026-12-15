import { expect, test } from "@playwright/test";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** План §3.2 `dm.spec.ts` (S4): создание DM, вложение, поиск находит сообщение. */
test.describe("direct messages", () => {
  test("DM создаётся, вложение отправляется, поиск находит", async ({ browser }) => {
    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    const a = await ctxA.newPage();
    const b = await ctxB.newPage();

    const loginA = process.env.E2E_USER_A ?? "alice@example.test";
    const loginB = process.env.E2E_USER_B ?? "bob@example.test";
    const password = process.env.E2E_PASSWORD ?? "e2e-password-1";

    async function login(page: typeof a, login: string) {
      await page.goto("/");
      await page.getByRole("link", { name: "Вход" }).click();
      await page.getByLabel(/ник|почт/i).fill(login);
      await page.getByLabel(/пароль/i).fill(password);
      await page.getByRole("button", { name: "Войти" }).click();
    }
    await login(a, loginA);
    await login(b, loginB);

    // A открывает DM с B (каталог пользователей по нику, §4.5 user search).
    await a.getByRole("button", { name: /новое сообщение|написать|dm/i }).first().click();
    const nickB = loginB.split("@")[0];
    await a.getByLabel(/поиск|ник/i).fill(nickB);
    await a.getByText(new RegExp(nickB, "i")).first().click();

    const marker = `dm-${Date.now()}`;
    await a.getByLabel(/сообщение|написать/i).fill(marker);
    await a.keyboard.press("Enter");
    await expect(b.getByText(marker)).toBeVisible({ timeout: 3000 });

    // Вложение (маленький текстовый файл) доходит до B.
    const filePath = join(tmpdir(), `lc-e2e-${Date.now()}.txt`);
    writeFileSync(filePath, "lightcord e2e attachment");
    await a.locator('input[type="file"]').first().setInputFiles(filePath);
    await expect(b.getByText(/lc-e2e-.*\.txt/)).toBeVisible({ timeout: 5000 });

    // Поиск находит сообщение внутри DM.
    await b.getByRole("button", { name: /поиск/i }).first().click();
    await b.getByPlaceholder(/поиск/i).fill(marker);
    await b.keyboard.press("Enter");
    await expect(b.getByText(marker).first()).toBeVisible({ timeout: 5000 });

    await ctxA.close();
    await ctxB.close();
  });
});
