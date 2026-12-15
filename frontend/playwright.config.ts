import { defineConfig, devices } from "@playwright/test";

/**
 * LightCord e2e (план §3.2). Requires the app + backend running:
 *   backend: docker compose up (app on :8080 behind Caddy) or vite dev server
 *            proxying /api and /ws to the backend.
 * Base URL defaults to the Vite dev server; override with E2E_BASE_URL.
 *
 * NOTE: `npm install` (incl. @playwright/test) is performed by the frontend
 * worker stage (S1 task 8). Until frontend/package.json exists with
 * @playwright/test as a devDependency, run:
 *   npm i -D @playwright/test && npx playwright install chromium webkit
 */
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [["list"]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:5173",
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "desktop-chromium",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
    {
      name: "mobile-chrome",
      use: { ...devices["Pixel 7"], viewport: { width: 390, height: 844 } },
    },
    {
      name: "mobile-webkit",
      use: { ...devices["iPhone 14"], viewport: { width: 390, height: 844 } },
    },
    {
      name: "no-webgl",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1440, height: 900 },
        launchOptions: { args: ["--disable-3d-apis"] },
      },
    },
  ],
});
