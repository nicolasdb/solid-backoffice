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
import type { Collective } from "./collective";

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

/** Reads sources.ttl (through read.ts) and lists pad/; never throws, the answer says what could not be read. */
export async function loadNews(collective: Pick<Collective, "configUrl" | "layout">): Promise<News> {
  void collective;
  throw new Error("not implemented");
}

/** Pure: the file items in a sources.ttl (sc: or the older hs:/French terms), newest first. */
export function parseSources(turtle: string, sourcesUrl: string): NewsItem[] {
  void turtle; void sourcesUrl;
  throw new Error("not implemented");
}

/** The items not seen yet on this browser by this WebID for this collective (`group` = the collective's IRI). */
export function unseen(items: NewsItem[], webId: string, group: string): NewsItem[] {
  void items; void webId; void group;
  throw new Error("not implemented");
}

/** Marks these ids as seen on this browser. */
export function markSeen(ids: string[], webId: string, group: string): void {
  void ids; void webId; void group;
  throw new Error("not implemented");
}
