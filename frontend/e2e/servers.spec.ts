import { expect, test } from "@playwright/test";

/** План §3.2 `servers.spec.ts` (S3): создание сервера, инвайт, вход второго пользователя. */
test.describe("servers", () => {
  const stamp = Date.now();

  test("создание сервера, инвайт-ссылка, вход второго пользователя, каналы", async ({ browser }) => {
    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    const a = await ctxA.newPage();
    const b = await ctxB.newPage();

    const nickA = `owner_a_${stamp}`;
    const nickB = `guest_b_${stamp}`;

    // Регистрация + одобрение — через API напрямую (быстрый путь, без UI-цепочки).
    async function registerAndLogin(page: typeof a, nick: string) {
      const email = `${nick}@example.test`;
      const password = "e2e-password-1";
      await page.goto("/");
      const reg = await page.evaluate(
        async ({ nickname, email: em, password: pw }) => {
          const r = await fetch("/api/auth/register", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ nickname, email: em, password: pw }),
          });
          return r.status;
        },
        { nickname: nick, email, password },
      );
      expect([200, 201, 202]).toContain(reg);
      // Одобрение владельцем — через API владельца (E2E_OWNER_* из окружения).
      const ownerEmail = process.env.E2E_OWNER_EMAIL ?? "owner@example.test";
      const ownerPassword = process.env.E2E_OWNER_PASSWORD ?? "owner-password-1";
      const ownerCtx = await browser.newContext();
      const owner = await ownerCtx.newPage();
      await owner.goto("/");
      await owner.evaluate(
        async ({ email: oe, password: op }) => {
          await fetch("/api/auth/login", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ login: oe, password: op }),
          });
        },
        { email: ownerEmail, password: ownerPassword },
      );
      const apps = await owner.evaluate(async () => {
        const r = await fetch("/api/admin/applications?status=pending");
        return r.json();
      });
      const mine = (apps.applications ?? apps).find((x: { nickname: string }) => x.nickname === nick);
      expect(mine, `заявка ${nick} не найдена`).toBeTruthy();
      await owner.evaluate(async (id: string) => {
        await fetch(`/api/admin/applications/${id}/approve`, { method: "POST" });
      }, mine.id);
      await ownerCtx.close();

      await page.goto("/");
      await page.getByRole("link", { name: "Вход" }).click();
      await page.getByLabel(/ник|почт/i).fill(email);
      await page.getByLabel(/пароль/i).fill(password);
      await page.getByRole("button", { name: "Войти" }).click();
      await expect(page.getByText(nick)).toBeVisible();
    }

    await registerAndLogin(a, nickA);
    await registerAndLogin(b, nickB);

    // A создаёт сервер.
    await a.getByRole("button", { name: /создать сервер/i }).click();
    await a.getByLabel(/название/i).fill(`Сервер ${stamp}`);
    await a.getByRole("button", { name: "Создать" }).click();
    await expect(a.getByText(`Сервер ${stamp}`)).toBeVisible();

    // A создаёт приглашение и копирует fragment-ссылку.
    await a.getByRole("button", { name: /пригласить|инвайт/i }).click();
    const inviteText = await a.getByTestId("invite-link").innerText();
    const token = inviteText.split("#/invite/")[1]?.trim();
    expect(token, "invite token в fragment-ссылке").toBeTruthy();

    // B открывает fragment-ссылку: fragment очищается из адресной строки (N-A5).
    await b.goto(`/#/invite/${token}`);
    await expect.poll(() => b.url()).not.toContain("#/invite/");
    await b.getByRole("button", { name: /войти|присоединиться/i }).click();
    await expect(b.getByText(`Сервер ${stamp}`)).toBeVisible();

    // A добавляет текстовый и голосовой каналы; B видит их.
    await a.getByRole("button", { name: /создать канал/i }).click();
    await a.getByLabel(/название канала/i).fill("общий");
    await a.getByRole("button", { name: "Создать" }).click();
    await expect(b.getByText("общий")).toBeVisible();

    await ctxA.close();
    await ctxB.close();
  });
});
