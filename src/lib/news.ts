/**
 * What a collective collected lately: the "New" view's data (vps-infra
 * docs/explanation/mom-team-sharing-journey.md, step 3).
 *
 * CONTRACT (fixed before the view and this file were built in parallel; change
 * both sides together). Read-only: nothing here writes to a pod. "Seen" is
 * kept in this browser only (localStorage), never on a pod.
 *
 * Two shapes of snapshot live under the collective's `snapshots/`
 * (`collectivePath(collective, "snapshots/")`):
 * - files pulled by the connector: `<nick>/<slug>/<YYYY-MM-DDTHHMM>/<name>` +
 *   `provenance.ttl`, recorded in `snapshots/sources.ttl` (one element per
 *   file: sc:file, sc:lastSnapshot, sc:status, the source's sc:member);
 * - pads saved by solid-pad: `pad/<name>.md`, overwritten in place, with YAML
 *   frontmatter (source, revision, saved). Not in sources.ttl, no history.
 */
import { collectivePath, type Collective } from "./collective";

export type NewsKind = "file" | "pad";

export interface NewsItem {
  /** Stable across loads: a file's snapshot folder URL; a pad's file URL + "#" + its modified time. */
  id: string;
  kind: NewsKind;
  /** The file's name as a person reads it (decoded), or the pad's name. */
  title: string;
  /** The member's WebID (file); null for a pad (no author recorded). */
  author: string | null;
  /** The member's folder name under snapshots/ (their foaf:nick, slugged), or "pad". */
  authorLabel: string;
  /** ISO time the collective took this copy: a file's lastSnapshot folder name (UTC); a pad's listing modified time. */
  when: string;
  /** sources.ttl's status for a file ("pulled", "removed-at-source", ...); "saved" for a pad. */
  status: string;
  /** The copy the collective holds: the file inside its snapshot folder, or the pad's .md. */
  snapshotUrl: string;
  /** The original on the member's pod (sc:file), or the pad's frontmatter source; null when unknown. */
  sourceUrl: string | null;
}

export interface News {
  /** Newest first. */
  items: NewsItem[];
  /** null when read; "forbidden" (401/403: you cannot read what it collected), "absent" (404: nothing collected yet), "error" otherwise. */
  unreadable: null | "forbidden" | "absent" | "error";
  /** What went wrong, for the technical line; never shown as the main text. */
  detail?: string;
}

import { Parser } from "n3";
import { readTurtle } from "./read";
import { listFolder } from "./files";
import { NS } from "./vocab";

const NSES = [NS.sc, NS.hsLegacy];
/** A term by its current and older local names, in both namespaces. */
const terms = (...locals: string[]) => NSES.flatMap((ns) => locals.map((l) => ns + l));
const P = {
  source: terms("source"),
  member: terms("member", "membre"),
  element: terms("element"),
  file: terms("file", "fichier"),
  lastSnapshot: terms("lastSnapshot", "dernierInstantane"),
  status: terms("status", "statut"),
};

/** "2026-12-18T1402" (UTC) to ISO; null when the folder name is not a time. */
function folderTime(name: string): string | null {
  const m = name.match(/^(\d{4}-\d{2}-\d{2})T(\d{2})(\d{2})$/);
  if (!m) return null;
  const d = new Date(`${m[1]}T${m[2]}:${m[3]}:00.000Z`);
  return isNaN(d.getTime()) ? null : d.toISOString();
}

const byNewest = (a: NewsItem, b: NewsItem) => (a.when < b.when ? 1 : a.when > b.when ? -1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Pure: the file items in a sources.ttl (sc: or the older hs:/French terms), newest first. */
export function parseSources(turtle: string, sourcesUrl: string): NewsItem[] {
  const quads = new Parser({ baseIRI: sourcesUrl }).parse(turtle);
  const values = (s: string, preds: string[]) =>
    quads.filter((q) => q.subject.value === s && preds.includes(q.predicate.value)).map((q) => q.object.value);

  const memberOf = new Map<string, string>();
  for (const q of quads) {
    if (!P.element.includes(q.predicate.value)) continue;
    const member = values(q.subject.value, P.member)[0];
    if (member) memberOf.set(q.object.value, member);
  }
  void P.source;

  const elements = new Set(quads.filter((q) => P.file.includes(q.predicate.value)).map((q) => q.subject.value));
  const items: NewsItem[] = [];
  for (const el of elements) {
    const file = values(el, P.file)[0];
    const last = values(el, P.lastSnapshot)[0];
    if (!file || !last) continue;
    const folder = last.endsWith("/") ? last : last + "/";
    const segments = new URL(folder).pathname.split("/").filter(Boolean);
    const when = folderTime(segments[segments.length - 1] ?? "");
    if (!when) continue;
    let rawName = "";
    try {
      rawName = new URL(file).pathname.split("/").filter(Boolean).pop() ?? "";
    } catch {
      continue;
    }
    if (!rawName) continue;
    let title = rawName;
    try {
      title = decodeURIComponent(rawName);
    } catch {
      /* keep it as written */
    }
    const at = segments.indexOf("snapshots");
    items.push({
      id: folder,
      kind: "file",
      title,
      author: memberOf.get(el) ?? null,
      authorLabel: (at >= 0 ? segments[at + 1] : undefined) ?? "",
      when,
      status: values(el, P.status)[0] ?? "pulled",
      snapshotUrl: folder + rawName,
      sourceUrl: file,
    });
  }
  return items.sort(byNewest);
}

type Part = { state: "ok" } | { state: "absent" } | { state: "forbidden" } | { state: "error"; detail: string };

const statusOf = (err: unknown): number | undefined => {
  const s = (err as { status?: unknown } | null)?.status;
  return typeof s === "number" ? s : undefined;
};
const detailOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

function classify(status: number | undefined, what: string, err?: unknown): Part {
  if (status === 404) return { state: "absent" };
  if (status === 401 || status === 403) return { state: "forbidden" };
  return { state: "error", detail: err ? detailOf(err) : `${what}: ${status}` };
}

/** Reads sources.ttl (through read.ts) and lists pad/; never throws, the answer says what could not be read. */
export async function loadNews(collective: Pick<Collective, "configUrl" | "layout">): Promise<News> {
  const snapshots = collectivePath(collective, "snapshots/");
  const sourcesUrl = snapshots + "sources.ttl";
  const padUrl = snapshots + "pad/";
  const items: NewsItem[] = [];

  const files = (async (): Promise<Part> => {
    try {
      const res = await readTurtle(sourcesUrl);
      if (!res.ok) return classify(res.status, "sources.ttl");
      items.push(...parseSources(await res.text(), sourcesUrl));
      return { state: "ok" };
    } catch (err) {
      return classify(statusOf(err), "sources.ttl", err);
    }
  })();
  const pads = (async (): Promise<Part> => {
    try {
      for (const it of await listFolder(padUrl)) {
        if (it.isFolder || !it.name.toLowerCase().endsWith(".md")) continue;
        const when = (it.modified ?? new Date(0)).toISOString();
        items.push({
          id: it.url + "#" + when,
          kind: "pad",
          title: it.name.slice(0, -3),
          author: null,
          authorLabel: "pad",
          when,
          status: "saved",
          snapshotUrl: it.url,
          sourceUrl: null,
        });
      }
      return { state: "ok" };
    } catch (err) {
      return classify(statusOf(err), "pad/", err);
    }
  })();
  const parts = await Promise.all([files, pads]);
  items.sort(byNewest);

  if (parts.some((p) => p.state === "forbidden")) return { items, unreadable: "forbidden" };
  const bad = parts.find((p) => p.state === "error");
  if (bad && bad.state === "error") return { items, unreadable: "error", detail: bad.detail };
  if (parts.every((p) => p.state === "absent")) return { items: [], unreadable: "absent" };
  return { items, unreadable: null };
}

const SEEN_KEY = (webId: string, group: string) => "backoffice:seen:" + webId + " " + group;
const FIRST_USE_DAYS = 7;
const SEEN_CAP = 500;

interface SeenRecord {
  ids: string[];
  since: string;
}

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function readSeen(webId: string, group: string): SeenRecord | null {
  try {
    const raw = storage()?.getItem(SEEN_KEY(webId, group));
    if (!raw) return null;
    const v = JSON.parse(raw);
    if (!v || !Array.isArray(v.ids) || !v.ids.every((x: unknown) => typeof x === "string")) return null;
    return { ids: v.ids, since: typeof v.since === "string" ? v.since : "" };
  } catch {
    return null;
  }
}

function writeSeen(webId: string, group: string, ids: string[]): void {
  try {
    const record: SeenRecord = { ids: ids.slice(-SEEN_CAP), since: new Date().toISOString() };
    storage()?.setItem(SEEN_KEY(webId, group), JSON.stringify(record));
  } catch {
    /* private mode or quota: seen is a convenience */
  }
}

/** The items not seen yet on this browser by this WebID for this collective (`group` = the collective's IRI). */
export function unseen(items: NewsItem[], webId: string, group: string): NewsItem[] {
  const record = readSeen(webId, group);
  if (record) {
    const seen = new Set(record.ids);
    return items.filter((i) => !seen.has(i.id));
  }
  // First use: a new browser must not flood with old news.
  const cutoff = Date.now() - FIRST_USE_DAYS * 86_400_000;
  const old = items.filter((i) => new Date(i.when).getTime() < cutoff);
  writeSeen(webId, group, old.map((i) => i.id));
  const oldIds = new Set(old.map((i) => i.id));
  return items.filter((i) => !oldIds.has(i.id));
}

/** Marks these ids as seen on this browser. */
export function markSeen(ids: string[], webId: string, group: string): void {
  const have = readSeen(webId, group)?.ids ?? [];
  const merged = [...have.filter((x) => !ids.includes(x)), ...ids];
  writeSeen(webId, group, merged);
}
