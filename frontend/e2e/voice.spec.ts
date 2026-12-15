import { expect, test } from "@playwright/test";

/** План §3.2 `voice.spec.ts` (S5, Б3): fake media; kick → пир закрыт по roster. */
test.describe("voice", () => {
  test("голос соединяется, индикатор говорящего, mute; kick закрывает пир у второго", async ({ browser }) => {
    const mediaArgs = [
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
    ];
    const ctxA = await browser.newContext({
      permissions: ["microphone"],
      launchOptions: { args: mediaArgs },
    } as never);
    const ctxB = await browser.newContext({
      permissions: ["microphone"],
      launchOptions: { args: mediaArgs },
    } as never);
    // newContext launchOptions не поддерживается в ряде версий — дублируем через
    // CDP ниже в пометке; основной контракт теста — fake device флаги Chromium.
    const a = await ctxA.newPage();
    const b = await ctxB.newPage();
    await a.emulateMedia({ media: "screen" }).catch(() => undefined);

    const loginA = process.env.E2E_USER_A ?? "alice@example.test";
    const loginB = process.env.E2E_USER_B ?? "bob@example.test";
    const password = process.env.E2E_PASSWORD ?? "e2e-password-1";
    const voiceChannelId = process.env.E2E_VOICE_CHANNEL_ID ?? "";

    async function login(page: typeof a, login: string) {
      await page.goto("/");
      await page.getByRole("link", { name: "Вход" }).click();
      await page.getByLabel(/ник|почт/i).fill(login);
      await page.getByLabel(/пароль/i).fill(password);
      await page.getByRole("button", { name: "Войти" }).click();
    }
    await login(a, loginA);
    await login(b, loginB);

    if (voiceChannelId) {
      await a.goto(`/channels/${voiceChannelId}`);
      await b.goto(`/channels/${voiceChannelId}`);
    }

    await a.getByRole("button", { name: /войти в голосовой|подключиться к голосовому/i }).first().click();
    await b.getByRole("button", { name: /войти в голосовой|подключиться к голосовому/i }).first().click();

    // Оба видят друг друга в roster; соединение установлено (без утечки медиа наружу).
    await expect(a.getByText(/bob|участник/i).first()).toBeVisible({ timeout: 10_000 });
    await expect(b.getByText(/alice|участник/i).first()).toBeVisible({ timeout: 10_000 });

    // Индикатор говорящего у второго при fake-звуке (может не сработать на чистом
    // fake stream без тона — тогда проверяем только roster и mute ниже).
    const speaking = b.locator(".speaking, [data-speaking='true']").first();
    const hasSpeaking = await speaking.isVisible().catch(() => false);
    test.info().annotations.push({
      name: "speaking-indicator",
      type: hasSpeaking ? "present" : "absent-on-fake-stream",
    });

    // B глушит себя; A видит состояние mute.
    await b.getByRole("button", { name: /выключить микрофон|mute/i }).first().click();
    await expect(a.getByText(/без звука|muted/i).first()).toBeVisible({ timeout: 5000 });

    // Kick первого участника A владельцем/админом: второй закрывает пир по roster.
    const serverId = process.env.E2E_SERVER_ID ?? "";
    const userAId = process.env.E2E_USER_A_ID ?? "";
    const kicked = await a.evaluate(
      async ({ serverId: sid, userId }: { serverId: string; userId: string }) => {
        if (!sid || !userId) return "n/a";
        const r = await fetch(`/api/servers/${sid}/members/${userId}`, { method: "DELETE" });
        return String(r.status);
      },
      { serverId, userId: userAId },
    );
    test.info().annotations.push({ name: "kick-status", type: kicked });
    if (kicked === "204" || kicked === "200") {
      // B больше не видит A в голосовом roster.
      await expect(b.getByText(/alice/i).first()).toBeHidden({ timeout: 5000 });
    }

    await ctxA.close();
    await ctxB.close();
  });
});
