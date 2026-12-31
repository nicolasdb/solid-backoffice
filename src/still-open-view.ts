/**
 * The one message about what is still open inside a folder after a save took
 * access away (src/lib/still-open.ts looks; this says it). It sits in the page,
 * under what was saved: in Pods (the drawer, or above the list) and in a
 * collective's page after "Stop sharing". It stays until dismissed; a later
 * save inside the same folder looks again, one elsewhere that takes access
 * away replaces it. A look still running is dropped when its screen is left.
 * Memory only; it changes no rule.
 */
import type { Mode } from "./lib/acl";
import { readName } from "./lib/collective";
import { nameOf } from "./lib/files";
import { stillOpen, type Change, type Found, type OpenPlace, type Place } from "./lib/still-open";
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
  folder: string;
  names: Map<string, string>;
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
}

const host = () => document.querySelector<HTMLElement>("#still-open");

/** The place of the message on a screen; empty when there is none to show there. */
export function stillOpenBox(where: string): string {
  return `<div id="still-open" data-where="${esc(where)}">${render(where)}</div>`;
}

/** Wires the message after a draw; `openItem` leads to an item's access panel. */
export function bindStillOpen(openItem: (url: string) => void): void {
  open = openItem;
  const box = host();
  box?.querySelectorAll<HTMLElement>("[data-still]").forEach((b) => b.addEventListener("click", () => open(b.dataset.still!)));
  box?.querySelector("#still-close")?.addEventListener("click", () => {
    note = null;
    paint();
    focusView(document.querySelector<HTMLElement>("#drawer") ?? undefined);
  });
}

function paint(): void {
  const box = host();
  if (!box) return;
  box.innerHTML = render(box.dataset.where!);
  bindStillOpen(open);
}

/** An item was moved, renamed or deleted: the message no longer names it, or what was in it. */
export function dropStillOpen(url: string): void {
  if (!note?.found) return;
  const { open: listed, check, complete } = note.found;
  const stays = (p: { url: string }) => p.url !== url && !(url.endsWith("/") && p.url.startsWith(url));
  note.found = { open: listed.filter(stays), check: check.filter(stays), complete };
  if (!stays(note.changes[0]) || (complete && !note.found.open.length)) note = null;
}

/** After a save on `change.url`: says what inside is still open to whoever lost access. */
export async function lookInside(change: Change, where: string, ctx: LookContext): Promise<void> {
  const last = running ?? note;
  const again = last && change.url.startsWith(last.changes[0].url) ? last : null;
  if (!again && !change.url.endsWith("/")) return;
  const changes = [...(again?.changes ?? []), change];
  const first = changes[0].url;
  const mine: Note = { where, changes, folder: first === ctx.podUrl ? "My pod" : nameOf(first), names: ctx.names, found: null };
  running = mine;
  if (note && !note.found) note = null;
  const wanted = () => running === mine && host()?.dataset.where === where;
  const found = await stillOpen(changes, ctx.webId, ctx.podUrl, wanted, () => {
    if (!wanted()) return;
    note = mine;
    paint();
  });
  const something = found && (found.open.length || found.check.length || !found.complete);
  if (something && wanted()) {
    const unnamed = [...new Set(found.open.flatMap((o) => o.who.map((w) => w.who)))].filter((w) => /^http/i.test(w) && !ctx.names.has(w));
    const learn = async (webId: string) => {
      const name = await readName(webId);
      if (name) ctx.names.set(webId, name);
    };
    await within(Promise.all(unnamed.map(learn)), NAMES_MS).catch(() => {});
  }
  if (running !== mine) return; // a later save looks for itself
  const show = something && wanted();
  running = null;
  if (show) note = { ...mine, found };
  else if (note === mine || again) note = null;
  paint();
  if (!show) return;
  announce(title(note!));
  host()?.scrollIntoView?.({ block: "nearest" });
}

const title = ({ found, folder }: Note) => (found!.open.length ? `Still open inside ${folder}` : `Could not check everything inside ${folder}`);

function can(modes: Mode[]): string {
  const words = modesLabel(modes);
  return words.startsWith("can ") ? words : `can ${words}`;
}

function whoWords(item: OpenPlace, names: Map<string, string>): string {
  const name = (who: string) => (who === "public" ? "Anyone" : who === "authenticated" ? "Anyone signed in" : (names.get(who) ?? webIdName(who)));
  return item.who.map((w) => `${name(w.who)} ${can(w.modes)}`).join(", ");
}

function render(where: string): string {
  if (!note || (where !== "pods" && where !== note.where)) return "";
  if (!note.found) return `<p class="hint">Looking for what is still open inside ${esc(note.folder)}…</p>`;
  const { found, names } = note;
  const groups = new Map<string, Place[]>();
  for (const item of found.open) {
    const words = whoWords(item, names);
    groups.set(words, [...(groups.get(words) ?? []), item]);
  }
  const list = (words: string, places: Place[]) => `
    <p><strong>${esc(words)}</strong></p>
    <ul>${places.map((p) => `<li><button type="button" class="link-button" data-still="${esc(p.url)}">${esc(p.path)}</button></li>`).join("")}</ul>`;
  return `
    <section class="still-open" aria-labelledby="still-title">
      <div class="drawer-head"><h2 id="still-title">${esc(title(note))}</h2><button class="ghost small" type="button" id="still-close" aria-label="Dismiss">✕</button></div>
      ${found.open.length ? `<p class="hint">These have rules of their own, so your change did not reach them. Open one to change it.</p>` : ""}
      <div class="still-list">
        ${[...groups].sort(([a], [b]) => Number(b.startsWith("Anyone")) - Number(a.startsWith("Anyone"))).map(([words, places]) => list(words, places)).join("")}
        ${found.check.length ? list("Check these: this app does not understand their rules", found.check) : ""}
      </div>
      ${found.complete ? "" : `<p class="hint is-warn">Not everything could be checked. ${found.open.length ? "More" : "Something"} may still be open.</p>`}
    </section>`;
}
