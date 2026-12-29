import { defineConfig } from "@playwright/test";

/**
 * The robot browser (`npm run test:browser`, test/browser/): one person, one
 * browser, the real app on a throwaway server on this machine.
 *
 * No retries: a fault that shows up sometimes is a fault. The robot starts
 * the browser itself (test/browser/stage.ts), so its settings are there.
 */
export default defineConfig({
  testDir: "test/browser",
  testMatch: "robot.spec.ts",
  outputDir: "test/browser/output/playwright",
  reporter: [["./test/browser/reporter.ts"]],
  retries: 0,
  workers: 1,
  // Each wait has its own, shorter limit; this one only stops a robot that hangs.
  timeout: 300_000,
  expect: { timeout: 15_000 },
});
