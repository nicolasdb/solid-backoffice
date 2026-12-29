/**
 * What `npm run test:browser` prints: each step as it starts, then either
 * where the screenshots are or the whole failure report. A failure outside any
 * check (a time limit, a file that does not load) gets a report too.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { FullResult, Reporter, TestCase, TestError, TestResult } from "@playwright/test/reporter";
import { CURRENT, FAILURE, OUTPUT, plain, renderFailure, RESULT } from "./run";

export default class RobotReporter implements Reporter {
  constructor() {
    // An earlier run's answer must never be read as this one's.
    for (const file of [FAILURE, RESULT, CURRENT]) rmSync(file, { force: true });
  }

  printsToStdio(): boolean {
    return true;
  }

  onStdOut(chunk: string | Buffer): void {
    process.stdout.write(chunk);
  }

  onStdErr(chunk: string | Buffer): void {
    process.stderr.write(chunk);
  }

  onTestEnd(_test: TestCase, result: TestResult): void {
    if (result.status !== "passed") this.fallback(result.error, result.status);
    // The check under way then failed only because its browser was closed: say what really ended it.
    if (result.status === "timedOut") {
      const note = `**Stopped by the time limit** (\`timeout\` in playwright.config.ts), during the step below. What it says was seen is the browser being closed, not the fault: something before it took far too long.`;
      writeFileSync(FAILURE, readFileSync(FAILURE, "utf8").replace("**Step:**", () => `${note}\n\n**Step:**`));
    }
  }

  onError(error: TestError): void {
    this.fallback(error, "error");
  }

  onEnd(result: FullResult): void {
    const passed = result.status === "passed" && !existsSync(FAILURE);
    if (!passed) this.fallback(undefined, result.status);
    mkdirSync(dirname(RESULT), { recursive: true });
    writeFileSync(RESULT, JSON.stringify({ passed, finished: new Date().toISOString() }));
    const seconds = Math.round(result.duration / 1000);
    if (passed) console.log(`\nPassed in ${seconds} s. Everything it saw: ${OUTPUT}`);
    else console.log(`\n${readFileSync(FAILURE, "utf8")}\nFailed after ${seconds} s. This report: ${FAILURE}`);
  }

  /** A report for what no check caught. The first report written stays. */
  private fallback(error: TestError | undefined, status: string): void {
    if (existsSync(FAILURE)) return;
    mkdirSync(dirname(FAILURE), { recursive: true });
    const during = existsSync(CURRENT) ? JSON.parse(readFileSync(CURRENT, "utf8")) : null;
    writeFileSync(
      FAILURE,
      renderFailure({
        step: during ? `${during.step} (during or just after the check below)` : "Before step 1: the robot did not start",
        expected: during?.expected ?? "The robot starts.",
        seen: plain(error?.stack ?? error?.message ?? error?.value ?? `the run ended as "${status}", with no error given`),
        screenshot: null,
        cause: during?.cause ?? "The robot's own code, its settings, or packages not installed (`npm ci`).",
        files: during?.files ?? ["playwright.config.ts", "test/browser/robot.spec.ts", "package.json"],
        consoleErrors: [],
        requests: [],
        outside: [],
      })
    );
  }
}
