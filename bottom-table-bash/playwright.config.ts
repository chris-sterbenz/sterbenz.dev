import { defineConfig, devices } from "@playwright/test";

// Runs the built site in Cloudflare's local Workers runtime, so the page is
// checked with the Worker and the exact headers production sends.
export default defineConfig({
  testDir: "./tests",
  testMatch: "*.spec.ts",
  use: { baseURL: "http://127.0.0.1:8788" },
  webServer: {
    command:
      'npx wrangler dev --env="" --ip 127.0.0.1 --port 8788 --show-interactive-dev-session=false',
    cwd: "..",
    url: "http://127.0.0.1:8788/bottom-table-bash/",
    env: { WRANGLER_SEND_METRICS: "false" },
    reuseExistingServer: !process.env.CI,
    timeout: 120000,
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    {
      name: "mobile",
      use: { ...devices["iPhone 13"], defaultBrowserType: "chromium" },
    },
  ],
});
