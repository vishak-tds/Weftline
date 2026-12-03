import { defineConfig } from "@playwright/test";

/** Uses the Edge already installed on the machine, so nothing is downloaded. */
export default defineConfig({
  testDir: "e2e",
  timeout: 240_000,
  workers: 4,
  fullyParallel: true,
  reporter: [["list"]],
  use: { baseURL: "http://localhost:3210", channel: "msedge", viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" },
  webServer: { command: "npm run build && npx next start -p 3210", url: "http://localhost:3210/sign-in", timeout: 240_000, reuseExistingServer: false },
});
