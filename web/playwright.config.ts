import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  reporter: "list",
  // One server compiles pages on demand for every test.
  workers: 2,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  use: { baseURL: "http://localhost:4330", browserName: "chromium", headless: true, actionTimeout: 15_000, trace: "retain-on-failure" },
  webServer: {
    command: "tsx scripts/dev-local.ts",
    url: "http://localhost:4330/login",
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    env: { PORT: "4330", DEMO_PORT: "4398" },
  },
});
