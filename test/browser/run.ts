/**
 * One run of the robot, on disk (test/browser/output/, never committed):
 *
 *   failure.md   on a failure only: what an agent needs to fix it
 *   result.json  whether the run passed (the reviewer's script reads it)
 *   screens/     a screenshot of every screen, named after its step
 *   material/    what the reviewer gets: 01.png, 02.png…, and story.md
 *   app/         the build that was tested
 *
 * `check` wraps everything that can fail, from the build on, with what was
 * expected and a guess at the cause, written while the person who knew was
 * there.
 */
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, type Page } from "@playwright/test";
import type { Trap } from "./stage";
import type { Watch } from "./watch";

export const OUTPUT = resolve(import.meta.dirname, "output");
export const FAILURE = join(OUTPUT, "failure.md");
export const RESULT = join(OUTPUT, "result.json");
/** The check under way, for a failure that ends the robot before it can write its report. */
export const CURRENT = join(OUTPUT, "current.json");
const SCREENS = join(OUTPUT, "screens");
export const MATERIAL = join(OUTPUT, "material");

export interface Check {
  /** What should happen, in words. */
  expected: string;
  /** A guess at the cause, for whoever fixes it. */
  cause: string;
  /** Where to look first. */
  files: string[];
  /** The tab to photograph. */
  page?: Page;
}

export interface Failure extends Omit<Check, "page"> {
  step: string;
  seen: string;
  screenshot: string | null;
  screenText?: string;
  consoleErrors: string[];
  requests: string[];
  outside: string[];
}

export function plain(text: string): string {
  return text.replace(/\u001b\[[0-9;]*m/g, "");
}

function list(lines: string[], none: string): string {
  if (!lines.length) return none;
  const counted = new Map<string, number>();
  for (const line of lines) counted.set(line, (counted.get(line) ?? 0) + 1);
  return [...counted].map(([line, n]) => `- ${line}${n > 1 ? ` (${n} times)` : ""}`).join("\n");
}

export function renderFailure(f: Failure): string {
  return `# The robot browser failed

\`npm run test:browser\` does in a real browser what docs/manual-tests.md, "Saving
and reading from solid-kit-core 0.5", asks a person to do. The robot is
test/browser/robot.spec.ts. It works on a throwaway server on this machine;
run the same command again to see the failure again.

**Step:** ${f.step}

**Expected:** ${f.expected}

**Seen:**

\`\`\`
${f.seen}
\`\`\`

**Screenshot:** ${f.screenshot ?? "none: no page was open, or it could not be photographed"}

**Likely cause (a guess, written with the check, not a finding):** ${f.cause}

**Files to look at first:**
${f.files.map((file) => `- ${file}`).join("\n")}
${f.outside.length ? `\n**Tried to leave this machine (blocked):**\n${list(f.outside, "")}\n` : ""}
**Text on the screen then:**

\`\`\`
${f.screenText ?? "(no page)"}
\`\`\`

**Browser console errors, whole run:**
${list(f.consoleErrors, "none")}

**Requests refused or failed, whole run:**
${list(f.requests, "none")}

Some of these are there on a good run too: 404 for /id.jsonld and /skin.css (an
instance may have none), 404 for the person's collective.ttl, config.ttl, inbox/
and settings/ files not made yet, 401 before sign-in, and three 412 for the
note, the saves step 3 wants refused.
`;
}

export class Run {
  step = "Before step 1";
  watch: Watch | null = null;
  trap: Trap | null = null;
  private screens = 0;
  private story: string[] = [];

  constructor() {
    rmSync(OUTPUT, { recursive: true, force: true });
    mkdirSync(SCREENS, { recursive: true });
    mkdirSync(MATERIAL, { recursive: true });
  }

  begin(step: string): void {
    this.step = step;
    console.log(step);
  }

  async check<T>(what: Check, body: () => Promise<T>): Promise<T> {
    const { page, ...words } = what;
    writeFileSync(CURRENT, JSON.stringify({ step: this.step, ...words }));
    try {
      return await body();
    } catch (err) {
      let screenshot: string | null = null;
      let screenText: string | undefined;
      if (page) {
        const file = join(OUTPUT, "failure.png");
        await page.screenshot({ path: file, animations: "allow", caret: "initial", timeout: 5000 }).then(
          () => (screenshot = file),
          () => {}
        );
        screenText = await page.locator("body").innerText({ timeout: 2000 }).then(
          (text) => text.replace(/\n\s*\n+/g, "\n").slice(0, 2000),
          () => undefined
        );
      }
      const failure: Failure = {
        step: this.step,
        ...words,
        seen: plain(err instanceof Error ? err.message : String(err)).slice(0, 4000),
        screenshot,
        screenText,
        consoleErrors: this.watch?.consoleErrors ?? [],
        requests: this.watch?.problems() ?? [],
        outside: this.left(),
      };
      writeFileSync(FAILURE, renderFailure(failure));
      throw err;
    }
  }

  /** What tried to leave this machine so far: seen by the trap, or by a page. */
  left(): string[] {
    return [...new Set([...(this.trap?.caught ?? []), ...(this.watch?.outside() ?? [])])];
  }

  /**
   * What the person sees now: the window, nothing added. With a `story`, the
   * screen is also the reviewer's, under a number only. A story line says what
   * the person wanted or did; never what should happen, or did.
   */
  async screen(page: Page, name: string, story?: string): Promise<void> {
    const file = join(SCREENS, `${String(++this.screens).padStart(2, "0")}-${name}.png`);
    // A folder's count or an item's rules still being read ("…") would be a screen nobody has time to see.
    await expect(page.locator(".is-loading")).toHaveCount(0);
    await page.screenshot({ path: file, animations: "allow", caret: "initial" });
    if (!story) return;
    const number = `${String(this.story.length + 1).padStart(2, "0")}.png`;
    copyFileSync(file, join(MATERIAL, number));
    this.story.push(`**${number}**: ${story}`);
    writeFileSync(join(MATERIAL, "story.md"), `# What the person wanted\n\n${this.story.join("\n\n")}\n`);
  }

  get counts(): { screens: number; material: number } {
    return { screens: this.screens, material: this.story.length };
  }
}
