/**
 * An open tab notices that the server now serves other files than the ones it
 * runs, and asks for a reload. When, how firmly and why: docs/explanation/new-version.md.
 */
import { announce } from "./ui/a11y";

const OTHER = "Another version of this app is online. Save what you are writing, then reload.";
const REFUSED = "Nothing was changed: another version of this app is online. Copy anything you typed, reload, then do it again.";
const LEFT = "Nothing was changed: you closed it or left before it started.";
const NOT_LOADED = "a part of the app did not load. Check your connection, or reload if another version is online.";
const UNSAVED = "Something you typed is not saved. Save it or copy it first: reloading loses it.";
const RUNNING = "A change is still being made. Wait until it is done, then reload.";

/** While the tab is in view: how often it asks, and the least time between two questions. */
export const EVERY_MS = 10 * 60_000;
export const GAP_MS = 60_000;

/** `unsaved`: text typed and not saved, on screen or not. `sending`: files on their way, outside `change`. */
export type Hooks = { unsaved(): boolean; sending(): boolean; reload(): void };

let hooks: Hooks;
let mine = "";
let theirs = "";
let askedAt = Date.now();
let running = 0;
let bar: HTMLElement | null = null;

/** The hashed files a page starts with: the same code has the same names, whoever built it. "" when it is not a build of the app. */
export function filesOf(page: ParentNode): string {
  if (!page.querySelector('script[type="module"][src^="/assets/"]')) return "";
  const files = page.querySelectorAll('script[type="module"][src^="/assets/"], link[rel="stylesheet"][href^="/assets/"]');
  return [...files].map((el) => el.getAttribute("src") ?? el.getAttribute("href")).sort().join(" ");
}

/** Asks the server which files it serves now. No answer (offline, a restart), or one that is not the app: what was known stays. */
async function ask(): Promise<void> {
  if (!mine) return; // `npm run dev`, tests
  askedAt = Date.now();
  // "reload": past the browser's cache, which may keep the page for days without a cache header. 4 s: nobody is held up.
  const html = await fetch("/", { cache: "reload", signal: AbortSignal.timeout(4_000) })
    .then((res) => (res.ok && !res.redirected ? res.text() : ""))
    .catch(() => "");
  theirs = filesOf(new DOMParser().parseFromString(html, "text/html")) || theirs;
  if (theirs === mine) bar?.remove(); // put back as it was
  else if (theirs && !bar?.isConnected) show(OTHER);
}

function show(words: string, button = "Reload"): void {
  if (!bar) {
    bar = document.createElement("section");
    bar.className = "notice version-bar";
    bar.setAttribute("aria-label", "Another version");
    bar.innerHTML = `<p></p><button type="button" class="small"></button>`;
    const reload = bar.querySelector("button")!;
    reload.addEventListener("click", () => {
      if (running || hooks.sending()) show(RUNNING);
      else if (hooks.unsaved() && reload.textContent === "Reload") show(UNSAVED, "Reload anyway");
      else hooks.reload();
    });
  }
  bar.querySelector("p")!.textContent = words;
  bar.querySelector("button")!.textContent = button;
  // First in the page: the first stop of the Tab key, and never drawn over by a screen.
  if (!bar.isConnected) document.body.prepend(bar);
  announce(words);
}

/** What closes, cancels or leads elsewhere. */
const AWAY = 'a[href], [id$="-close"], [id$="-cancel"], [id$="-scrim"], [data-stop-cancel], [data-agent-cancel]';

/**
 * Asks now, and stops there when this tab runs another version. While it waits the page
 * takes no click and no key, so what is then written is what was on screen at the press.
 * Closing, cancelling or leaving meanwhile (Escape and Back too) means nothing is written.
 */
async function sameVersion(): Promise<void> {
  const { body } = document;
  const { href } = location;
  const focused = document.activeElement as HTMLElement | null;
  let away: HTMLElement | null | undefined;
  const press = (event: Event) => {
    if (event instanceof KeyboardEvent) return void (event.key === "Escape" && (away = body));
    // An inert page does not say what was under the click: look, then close it again.
    body.inert = false;
    away ??= document.elementFromPoint((event as MouseEvent).clientX, (event as MouseEvent).clientY)?.closest<HTMLElement>(AWAY);
    body.inert = true;
  };
  body.inert = true;
  // Capture: the press that started this is past that point already, and is not one of them.
  window.addEventListener("click", press, true);
  window.addEventListener("keydown", press, true);
  await ask();
  window.removeEventListener("click", press, true);
  window.removeEventListener("keydown", press, true);
  body.inert = false;
  if (document.activeElement === body) focused?.focus({ preventScroll: true });
  away?.click();
  if (away || location.href !== href) throw new Error(LEFT);
  if (!theirs || theirs === mine) return;
  show(REFUSED);
  throw new Error(REFUSED);
}

/** Every change to rules, move and delete runs in here: refused on another version, and Reload waits until it ends. */
export async function change<T>(action: () => Promise<T>, anyVersion = false): Promise<T> {
  running++;
  try {
    if (!anyVersion) await sameVersion();
    return await action();
  } finally {
    running--;
  }
}

/** Called once, before anything is loaded on demand: a lazy part may add its own stylesheet to the page. */
export function watchVersion(given: Hooks): void {
  hooks = given;
  mine = filesOf(document);
  const look = () => {
    if (!document.hidden && Date.now() - askedAt >= GAP_MS) void ask();
  };
  document.addEventListener("visibilitychange", look);
  window.addEventListener("online", look);
  setInterval(look, EVERY_MS);
  // Every import() of the build goes through Vite, which says so here, then throws this same error.
  window.addEventListener("vite:preloadError", (event) => {
    event.payload.message = NOT_LOADED;
    void ask();
  });
}
