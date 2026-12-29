/**
 * What the robot's browser sent and received, by listening only (as the
 * Network tab does): nothing here holds or changes a request.
 */
import { expect, type BrowserContext, type Page } from "@playwright/test";

export interface Seen {
  page: Page | null;
  method: string;
  url: string;
  /** null while it is on its way. */
  status: number | null;
  /** The version a write was sent for (`If-Match`), or `If-None-Match` for a read or a creation. */
  ifMatch: string | null;
  ifNoneMatch: string | null;
  /** Why it failed without an answer: the red lines of the Network tab. */
  failed: string | null;
}

export class Watch {
  readonly requests: Seen[] = [];
  readonly consoleErrors: string[] = [];
  /** Exceptions no code of the page caught. */
  readonly uncaught: string[] = [];

  constructor(context: BrowserContext) {
    const known = new Map<object, Seen>();
    context.on("request", (request) => {
      let page: Page | null = null;
      try {
        page = request.frame().page();
      } catch {
        /* a page still opening: counted, with no tab */
      }
      const headers = request.headers();
      const seen: Seen = {
        page,
        method: request.method(),
        url: request.url(),
        status: null,
        ifMatch: headers["if-match"] ?? null,
        ifNoneMatch: headers["if-none-match"] ?? null,
        failed: null,
      };
      known.set(request, seen);
      this.requests.push(seen);
    });
    context.on("response", (response) => {
      const seen = known.get(response.request());
      if (seen) seen.status = response.status();
    });
    context.on("requestfailed", (request) => {
      const seen = known.get(request);
      if (seen) seen.failed = request.failure()?.errorText ?? "failed";
    });
    context.on("console", (message) => {
      if (message.type() === "error") this.consoleErrors.push(`${message.text()} (${message.location().url})`);
    });
    context.on("weberror", (error) => {
      const said = `uncaught: ${error.error().stack ?? error.error().message}`;
      this.consoleErrors.push(said);
      this.uncaught.push(said);
    });
  }

  /** Now, to look only at what comes after an action. */
  mark(): number {
    return this.requests.length;
  }

  since(mark: number, page: Page, method: string, url: string): Seen[] {
    return this.requests.slice(mark).filter((r) => r.page === page && r.method === method && r.url === url);
  }

  /**
   * The answers to `method url` from this tab since `mark`, one word each
   * ("200", "304", "failed: …"), once there are at least `atLeast` and none is
   * still on its way. Never an empty list: no request at all is a failure.
   */
  async answers(mark: number, page: Page, method: string, url: string, atLeast = 1): Promise<string[]> {
    const words = () => this.since(mark, page, method, url).map((r) => (r.failed ? `failed: ${r.failed}` : r.status === null ? "waiting" : String(r.status)));
    await expect
      .poll(() => (words().includes("waiting") ? -1 : words().length), {
        message: `answered ${method} requests for ${url} from this tab (at least ${atLeast} wanted; -1: one has no answer yet)`,
      })
      .toBeGreaterThanOrEqual(atLeast);
    return words();
  }

  /** Requests from any page to a host that is not this machine. */
  outside(): string[] {
    return this.requests
      .filter((r) => /^(https?|wss?):/.test(r.url) && !["localhost", "127.0.0.1"].includes(new URL(r.url).hostname))
      .map((r) => `${r.method} ${r.url}`);
  }

  /** Refused or failed requests, for a failure's report. */
  problems(): string[] {
    return this.requests
      .filter((r) => r.failed || (r.status ?? 0) >= 400)
      .map((r) => `${r.failed ?? r.status} ${r.method} ${r.url}`);
  }
}
