/**
 * The one message about what is still open inside a folder after a save took
 * access away (src/lib/still-open.ts looks; this says it). It sits in the page,
 * under what was saved: in Pods (the drawer, or above the list) and in a
 * collective's page after "Stop sharing". It stays until dismissed, and a look
 * goes on to its end, whatever screen is open. A later save, move, rename or
 * delete inside the same folder looks again; a save elsewhere that takes access
 * away replaces it, and any other leaves it alone.
 * Memory only; it changes no rule.
 */
import type { Mode } from "./lib/acl";
import { readName } from "./lib/collective";
import { nameOf } from "./lib/files";
import { isIn, stillOpen, tookAway, type Change, type Found, type Moved, type OpenPlace, type Place } from "./lib/still-open";
import { modesLabel } from "./raw-rules";
import { announce, focusView } from "./ui/a11y";
import { webIdName } from "./ui/address";
import { esc } from "./ui/patterns";
import { within } from "./who-opens";

export interface LookContext {
  webId: string;
  podUrl: string;
  /** Labels already known; the names read here are added. */
  names: Map<string, string>;
}

interface Note {
  /** The screen it was started from: "pods", or a collective's address. */
  where: string;
  changes: Change[];
  moved: Moved[];
  ctx: LookContext;
  /** Null while looking. */
  found: Found | null;
}

const NAMES_MS = 3000;
let running: Note | null = null;
let note: Note | null = null;
let open: (url: string) => void = () => {};

/** An item to open in Pods' access panel, once Pods is on screen. */
export const arriving: { url: string | null } = { url: null };

export function forgetStillOpen(): void {
  running = note = arriving.url = null;
  paint();
}

/** Replaced at sign-out: a save still on its way then has nobody to tell. */
let signIn = {};
export function endStillOpen(): void {
  signIn = {};
  forgetStillOpen();
}

/** `lookInside` for a save about to be made: it does nothing once that person signed out. */
export function lookAfterSave(): typeof lookInside {
  const mine = signIn;
  return async (...args) => (mine === signIn ? lookInside(...args) : undefined);
}

const host = () => document.querySelector<HTMLElement>("#still-open");

/** The place of the message on a screen; `bindStillOpen` fills it. */
export function stillOpenBox(where: string): string {
  return `<div id="still-open" data-where="${esc(where)}"></div>`;
}

/** Shows the message after a draw; `openItem` leads to an item's access panel. */
export function bindStillOpen(openItem: (url: string) => void): void {
  open = openItem;
  paint();
}

function paint(): void {
  const box = host();
  if (!box) return;
  box.innerHTML = render(box.dataset.where!);
  box.querySelectorAll<HTMLElement>("[data-still]").forEach((b) => b.addEventListener("click", () => open(b.dataset.still!)));
  box.querySelector("#still-close")?.addEventListener("click", () => {
    note = null;
    paint();
    focusView(document.querySelector<HTMLElement>("#drawer") ?? undefined);
  });
}

/** An item was moved or renamed, or deleted (`to` null): looks again when the message is about it. */
export async function movedStillOpen(from: string, to: string | null): Promise<void> {
  const last = running ?? note;
  if (!last) return;
  const { url: folder, gone } = last.changes[0];
  if (![...(gone ? [] : [folder]), ...last.moved.map((m) => m.to)].some((u) => isIn(from, u) || isIn(u, from))) return;
  const whole = !gone && isIn(folder, from);
  const at = (url: string) => (to && isIn(url, from) ? to + url.slice(from.length) : url);
  const moved = last.moved.filter((m) => to || !isIn(m.to, from)).map((m) => ({ from: whole ? at(m.from) : m.from, to: at(m.to) }));
  if (!to && !moved.length && (whole || gone)) return forgetStillOpen();
  if (to && !whole && !last.moved.some((m) => m.to === from)) moved.push({ from, to });
  const changes = last.changes.map((c) => (c.gone ? c : { ...c, url: at(c.url), gone: !to && isIn(c.url, from) }));
  await look({ ...last, changes, moved, found: null });
}

/** After a save on `change.url`: says what inside is still open to whoever lost access. */
export async function lookInside(change: Change, where: string, ctx: LookContext): Promise<void> {
  const last = running ?? note;
  // What it is about: the closed folder, and what was moved out of it.
  const about = last ? [...last.changes.slice(0, 1).filter((c) => !c.gone).map((c) => c.url), ...last.moved.map((m) => m.to)] : [];
  const again = about.some((u) => isIn(change.url, u)) ? last : null;
  const took = tookAway(change);
  if (!again && !took) return;
  const changes = (again?.changes ?? []).map((c) => (c.url === change.url ? { ...c, saved: change.saved } : c));
  await look({ where, changes: took ? [...changes, change] : changes, moved: again?.moved ?? [], ctx, found: null });
}

async function look(mine: Note): Promise<void> {
  const { webId, podUrl, names } = mine.ctx;
  running = note = mine;
  paint();
  const found = await stillOpen(mine.changes, mine.moved, webId, podUrl, () => running === mine);
  const something = found && (found.open.length || found.check.length || !found.complete);
  if (something) {
    const unnamed = [...new Set(found.open.flatMap((o) => o.who.map((w) => w.who)))].filter((w) => /^http/i.test(w) && !names.has(w));
    const learn = async (who: string) => {
      const name = await readName(who);
      if (name) names.set(who, name);
    };
    await within(Promise.all(unnamed.map(learn)), NAMES_MS).catch(() => {});
  }
  if (running !== mine) return; // a later one looks for itself
  running = null;
  note = something ? { ...mine, found } : null;
  paint();
  const box = host();
  if (!note || !box?.firstElementChild) return;
  announce(title(note));
  if (box.closest(".drawer, .step")) box.scrollIntoView?.({ block: "nearest" });
}

const folderName = ({ changes, ctx }: Note) => (changes[0].url === ctx.podUrl ? "My pod" : nameOf(changes[0].url));

const title = (n: Note) => `${n.found!.open.length ? "Still open" : "Could not check everything"} inside ${folderName(n)}`;

function can(modes: Mode[]): string {
  const words = modesLabel(modes);
  return words.startsWith("can ") ? words : `can ${words}`;
}

function whoWords(item: OpenPlace, names: Map<string, string>): string {
  const name = (who: string) => (who === "public" ? "Anyone with the link" : who === "authenticated" ? "Anyone signed in" : (names.get(who) ?? webIdName(who)));
  return item.who.map((w) => `${name(w.who)} ${can(w.modes)}`).join(", ");
}

function render(where: string): string {
  if (!note || (where !== "pods" && where !== note.where)) return "";
  if (!note.found) return `<p class="hint">Looking for what is still open inside ${esc(folderName(note))}…</p>`;
  const { found, ctx } = note;
  const groups = new Map<string, Place[]>();
  for (const item of found.open) {
    const words = whoWords(item, ctx.names);
    groups.set(words, [...(groups.get(words) ?? []), item]);
  }
  const list = (words: string, places: Place[]) => `
    <p><strong>${esc(words)}</strong></p>
    <ul>${places.map((p) => `<li><button type="button" class="link-button" data-still="${esc(p.url)}">${esc(p.path)}</button></li>`).join("")}</ul>`;
  return `
    <section class="still-open" aria-labelledby="still-title">
      <div class="drawer-head"><h2 id="still-title">${esc(title(note))}</h2><button class="ghost small" type="button" id="still-close" aria-label="Dismiss">✕</button></div>
      ${found.open.length ? `<p class="hint">These have rules of their own, so your change did not reach them. Press a name to change who can access it.${found.open.some((o) => o.url.endsWith("/")) ? " What is inside a folder named here may be open too." : ""}</p>` : ""}
      <div class="still-list">
        ${[...groups].sort(([a], [b]) => Number(b.startsWith("Anyone")) - Number(a.startsWith("Anyone"))).map(([words, places]) => list(words, places)).join("")}
        ${found.check.length ? list("Check these: this app does not understand their rules", found.check) : ""}
      </div>
      ${found.complete ? "" : `<p class="hint is-warn">Not everything could be checked. ${found.open.length ? "More" : "Something"} may still be open.</p>`}
    </section>`;
}
