/**
 * Collectives, membership and publication — solid-kit ADR 006, member side.
 *
 * Everything here is either a pure parse/serialize function (tested without a
 * pod) or a thin write that does one protocol step. The backoffice is generic:
 * nothing about a particular collective is hardcoded. A collective is described
 * by its entry file on its own pod: `collective.ttl`, or `config.ttl` in the
 * layout before (solid-kit ADR 006 §10, proposed 2026-12-04).
 *
 * Two rules from the ADR that the code has to keep:
 *
 * - MEMBERSHIP IS READ FROM BOTH SIDES, NEVER STORED. The member's profile says
 *   `org:memberOf`; the collective's roster says `foaf:member`. The state is
 *   computed from the two every time. There is no "status" field to go stale.
 * - MEMBERSHIP GRANTS NOTHING. Joining writes the profile and sends a request;
 *   publishing is a separate, per-WebID ACL grant. Never a group in an ACL.
 */
import { Parser, type Quad } from "n3";
import {
  getSolidDataset,
  getThing,
  saveSolidDatasetAt,
  setThing,
  addUrl,
  removeUrl,
  setStringNoLocale,
  setUrl,
  getUrlAll,
  createThing,
} from "@inrupt/solid-client";
import { authFetch } from "./auth";
import { readTurtle } from "./read";
import { NS } from "./vocab";

export { NS };
export { buildJoin, buildAnnounce, buildUndoAnnounce } from "./activity";

const FOAF_NAME = NS.foaf + "name";
const FOAF_MEMBER = NS.foaf + "member";
const MEMBER_OF = NS.org + "memberOf";
const DELEGATES = NS.acl + "delegates";
const INBOX = NS.ldp + "inbox";

/**
 * What a collective's `config.ttl` declares.
 *
 * The collective's IRI IS the group IRI: `config.ttl#hyperscope`. So the
 * `org:memberOf` link in a member's profile, followed, leads straight to this
 * description — the app finds a member's collectives from their profile, with
 * no list of collectives built into it.
 *
 * Whether members share a folder with it is `sharing` (solid-kit ADR 006 §7,
 * amended 2026-11-17): on with `sc:feature sc:Sharing`, which then needs
 * exactly one agent, and always on for a config still in the old `hs:`
 * namespace. Off, the collective is membership only: no agent is needed and
 * nothing is shared with it.
 */
interface CollectiveBase {
  /** The entry file: `collective.ttl`, or `config.ttl` in the layout before. */
  configUrl: string;
  /**
   * Where the collective keeps its folders (ADR 006 §10), told by the entry
   * file's name only: `collective` puts them under `collective/` beside
   * `collective.ttl`; `root` is the layout before, beside `config.ttl`.
   */
  layout: Layout;
  /**
   * The IRI it had before it moved (`…/config.ttl#name`), when it was reached
   * through the forwarding note its old `config.ttl` keeps. Members not yet
   * moved still point at it: see `isNamedBy`.
   */
  movedFrom?: string;
  /** The IRI members point at with `org:memberOf`, and the roster lists under. */
  group: string;
  name: string;
  /** The document listing `<group> foaf:member <WebID>`. Readable by members only. */
  roster: string;
  /** Where `as:Join` and `as:Announce` go. Signed-in agents may Append. */
  inbox: string;
  /**
   * The folder the collective suggests a member shares through, relative to
   * their pod root, e.g. "output2/hyperscope/" (`sc:suggestedFolder`, which
   * was `hs:bundleFolder`). Only a suggestion: the member picks the folder
   * (`settings/collectives.ttl`). Always there in the old namespace.
   */
  suggestedFolder?: string;
  /** The welcome screen's title for people it invites (`schema:slogan`), when it has exactly one. */
  slogan?: string;
  /** The paragraph under it (`schema:description`), when it has exactly one. */
  description?: string;
}

export type Collective = CollectiveBase &
  (
    | {
        /** Members share a folder with `agent`. */
        sharing: true;
        /** The collective's agent: the one WebID a member grants Read to when sharing. */
        agent: string;
      }
    | {
        /** Membership only: nothing is shared with it. */
        sharing: false;
        /** An agent it names anyway: a name to show, never a grant. */
        agent?: string;
      }
  );

export type Layout = "collective" | "root";

/** The entry files, in the order a pod root is searched (ADR 006 §10). */
export const ENTRY_FILES = ["collective.ttl", "config.ttl"] as const;

function layoutOf(configUrl: string): Layout {
  return new URL(configUrl).pathname.endsWith("/collective.ttl") ? "collective" : "root";
}

/**
 * A folder of the collective, from its path inside the collective's own
 * space: "snapshots/" is `collective/snapshots/` beside a collective.ttl and
 * the root's `snapshots/` beside a config.ttl (callers pass the old names for
 * the old layout).
 */
export function collectivePath(collective: Pick<Collective, "configUrl" | "layout">, path: string): string {
  return new URL((collective.layout === "collective" ? "collective/" : "") + path, collective.configUrl).href;
}

/**
 * Whether an address names this collective: its IRI, its entry file, or the
 * IRI it had before it moved. A member who has not moved yet still says
 * `org:memberOf <…/config.ttl#name>`, and is a member all the same.
 */
export function isNamedBy(collective: Pick<Collective, "group" | "configUrl" | "movedFrom">, address: string): boolean {
  return address === collective.group || address === collective.configUrl || (!!collective.movedFrom && address === collective.movedFrom);
}

/** Whether a profile's `org:memberOf` list names this collective. */
export function declaresMembership(memberOf: string[], collective: Pick<Collective, "group" | "configUrl" | "movedFrom">): boolean {
  return memberOf.some((m) => m === collective.group || (!!collective.movedFrom && m === collective.movedFrom));
}

const OWL_SAME_AS = "http://www.w3.org/2002/07/owl#sameAs";

/**
 * Where a forwarding note sends a reader, or null when the document is not
 * one. After a move, the old config.ttl holds only
 * `<config.ttl#name> owl:sameAs <collective.ttl#name>` (ADR 006 §10): no
 * type, no roster. A document that still declares a collective is never a
 * note, whatever else it says.
 */
export function forwardingTarget(turtle: string, docUrl: string, expected?: string): string | null {
  let quads: Quad[];
  try {
    quads = parse(turtle, docUrl);
  } catch {
    return null;
  }
  const declares = quads.some((q) => q.predicate.value === NS.rdf + "type" && /Collective$/.test(q.object.value));
  if (declares) return null;
  const targets = [
    ...new Set(quads.filter((q) => q.predicate.value === OWL_SAME_AS && (!expected || q.subject.value === expected)).map((q) => q.object.value)),
  ];
  return targets.length === 1 ? targets[0] : null;
}

function parse(turtle: string, base: string): Quad[] {
  return new Parser({ baseIRI: base }).parse(turtle);
}

function objectsOf(quads: Quad[], subject: string, predicate: string): string[] {
  return quads
    .filter((q) => q.subject.value === subject && q.predicate.value === predicate)
    .map((q) => q.object.value);
}

/** The prefix line a config.ttl needs for each namespace it may use. */
const KNOWN_PREFIXES: Record<string, string> = {
  sc: NS.sc,
  hs: NS.hsLegacy,
  foaf: NS.foaf,
  ldp: NS.ldp,
  schema: NS.schema,
  org: NS.org,
  rdf: NS.rdf,
};

/**
 * Parse errors say what the parser saw; for a missing prefix, also say the
 * line that fixes it (typically `schema:` added for the welcome words).
 */
function explainParseError(err: unknown, configUrl: string): Error {
  const message = err instanceof Error ? err.message : String(err);
  const prefix = /Undefined prefix "(\w+):"/.exec(message)?.[1];
  const fix = prefix && KNOWN_PREFIXES[prefix]
    ? ` Add this line at the top of the file: @prefix ${prefix}: <${KNOWN_PREFIXES[prefix]}> .`
    : "";
  return new Error(`${configUrl} is not valid Turtle: ${message}.${fix}`);
}

/**
 * Parses a collective's `config.ttl`. Throws, naming what is wrong, rather
 * than filling a default: a guessed agent WebID is a grant to the wrong party.
 *
 * Both namespaces are read (solid-kit ADR 006 §7): `sc:` and the old `hs:`.
 * A collective typed only `hs:Collective` is read exactly as before: its
 * agent and its folder are required, and sharing is on. One typed
 * `sc:Collective` shares only with `sc:feature sc:Sharing`. A term given in
 * both namespaces (`sc:agent` and `hs:agent`) is refused, not merged: which
 * one is meant cannot be told, and for the agent a guess is a grant.
 */
export function parseCollectiveConfig(turtle: string, configUrl: string, expected?: string): Collective {
  let quads: Quad[];
  try {
    quads = parse(turtle, configUrl);
  } catch (err) {
    throw explainParseError(err, configUrl);
  }
  const typed = (type: string) =>
    quads.filter((q) => q.predicate.value === NS.rdf + "type" && q.object.value === type).map((q) => q.subject.value);
  const declared = [...new Set([...typed(NS.sc + "Collective"), ...typed(NS.hsLegacy + "Collective")])];
  const subject = expected ? declared.find((d) => d === expected) : declared[0];
  if (!subject) {
    throw new Error(`${configUrl} declares no sc:Collective${expected ? ` named ${expected}` : ""}.`);
  }
  if (!expected && declared.length > 1) {
    throw new Error(`${configUrl} declares several collectives; use the address of one of them.`);
  }
  // Typed in the old namespace only: read as before §7.
  const legacy = !typed(NS.sc + "Collective").includes(subject);

  /** A term's values, from whichever namespace gives it, and its name in errors. */
  const term = (current: string, old: string): { values: string[]; label: string } => {
    const now = objectsOf(quads, subject, NS.sc + current);
    const before = objectsOf(quads, subject, NS.hsLegacy + old);
    if (now.length && before.length) {
      throw new Error(
        `${configUrl} gives both sc:${current} and hs:${old}: keep sc:${current} only. ` +
          "Which one is meant cannot be guessed (solid-kit ADR 006 §7)."
      );
    }
    return { values: now.length ? now : before, label: before.length || (legacy && !now.length) ? `hs:${old}` : `sc:${current}` };
  };
  const exactlyOne = ({ values, label }: { values: string[]; label: string }, why = ""): string => {
    if (values.length !== 1) throw new Error(`${configUrl}: ${why}expected exactly one ${label}, found ${values.length}.`);
    return values[0];
  };
  const atMostOne = ({ values, label }: { values: string[]; label: string }): string | undefined => {
    if (values.length > 1) throw new Error(`${configUrl}: expected at most one ${label}, found ${values.length}.`);
    return values[0];
  };
  const one = (predicate: string, label: string): string => exactlyOne({ values: objectsOf(quads, subject, predicate), label });

  // `sc:feature` is new with §7: the old namespace never had one.
  const sharing = legacy || objectsOf(quads, subject, NS.sc + "feature").includes(NS.sc + "Sharing");
  const agentTerm = term("agent", "agent");
  const folderTerm = term("suggestedFolder", "bundleFolder");
  const agent = sharing
    ? exactlyOne(agentTerm, legacy ? "" : "sc:feature sc:Sharing needs an agent: ")
    : atMostOne(agentTerm);
  // The old namespace required the folder; it stays required there.
  const suggestedFolder = legacy ? exactlyOne(folderTerm) : atMostOne(folderTerm);
  if (suggestedFolder !== undefined && !isFolderPath(suggestedFolder)) {
    throw new Error(`${configUrl}: ${folderTerm.label} must be a folder path like "output2/hyperscope/".`);
  }

  // Presentation only, so a repeated one is ignored rather than refused:
  // no grant depends on it (docs/reference/collective-files.md#welcome-copy).
  // schema.org is written with http:// or https://; both are read.
  const optional = (term: string): string | undefined => {
    const values = [NS.schema, "https://schema.org/"]
      .flatMap((ns) => objectsOf(quads, subject, ns + term))
      .map((v) => v.trim())
      .filter(Boolean);
    return values.length === 1 ? values[0] : undefined;
  };
  const slogan = optional("slogan");
  const description = optional("description");

  const base: CollectiveBase = {
    configUrl,
    layout: layoutOf(configUrl),
    group: subject,
    name: one(FOAF_NAME, "foaf:name"),
    roster: exactlyOne(term("roster", "roster")),
    inbox: one(INBOX, "ldp:inbox"),
    ...(suggestedFolder !== undefined ? { suggestedFolder } : {}),
    ...(slogan ? { slogan } : {}),
    ...(description ? { description } : {}),
  };
  if (sharing && agent !== undefined) return { ...base, sharing: true, agent };
  return { ...base, sharing: false, ...(agent !== undefined ? { agent } : {}) };
}

/**
 * A relative folder path inside the member's pod, such as "output2/hyperscope/":
 * plain segments, ending in "/". No "..", no ".", no absolute path — the config
 * is someone else's file, and it decides where the member's app creates a folder.
 */
function isFolderPath(value: string): boolean {
  if (!value.endsWith("/")) return false;
  const segments = value.slice(0, -1).split("/");
  return segments.every((seg) => /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(seg) && seg !== "." && seg !== "..");
}

/** What a WebID profile declares, member side. */
export interface MemberDeclaration {
  name: string | null;
  memberOf: string[];
  delegates: string[];
  inbox: string | null;
}

export function parseProfile(turtle: string, profileDocUrl: string, webId: string): MemberDeclaration {
  const quads = parse(turtle, profileDocUrl);
  return {
    name: objectsOf(quads, webId, FOAF_NAME)[0] ?? null,
    memberOf: objectsOf(quads, webId, MEMBER_OF),
    delegates: objectsOf(quads, webId, DELEGATES),
    inbox: objectsOf(quads, webId, INBOX)[0] ?? null,
  };
}

/** The WebIDs a roster lists as `foaf:member` of the group. */
export function parseRoster(turtle: string, rosterUrl: string, group: string): string[] {
  return objectsOf(parse(turtle, rosterUrl), group, FOAF_MEMBER);
}

export type MembershipState = "member" | "pending" | "left" | "none" | "unknown";

/**
 * The ADR 006 table. `listed` is `null` when the roster could not be read —
 * which is the normal case for someone whose request is still pending, since
 * only members may read it. That is "unknown", never "not a member".
 */
export function membershipState(declares: boolean, listed: boolean | null): MembershipState {
  if (listed === null) return declares ? "pending" : "unknown";
  if (declares) return listed ? "member" : "pending";
  return listed ? "left" : "none";
}

/** The profile document holding a WebID: the WebID without its fragment. */
export function profileDocOf(webId: string): string {
  const url = new URL(webId);
  url.hash = "";
  return url.href;
}

/** POSTs an activity to an inbox. Returns the created notification's URL. */
export async function sendToInbox(inbox: string, turtle: string): Promise<string | null> {
  const res = await authFetch(inbox, {
    method: "POST",
    headers: { "Content-Type": "text/turtle" },
    body: turtle,
  });
  if (!res.ok) {
    throw new Error(`The inbox at ${inbox} refused the message (${res.status}).`);
  }
  return res.headers.get("location");
}

/**
 * Edits the signed-in user's own profile. solid-client sends only the changed
 * triples as a PATCH, so a concurrent edit to some other triple in the same
 * document survives — which is why this is not a read-modify-PUT.
 */
export async function updateOwnProfile(
  webId: string,
  edit: (thing: ReturnType<typeof createThing>) => ReturnType<typeof createThing>
): Promise<void> {
  const docUrl = profileDocOf(webId);
  const dataset = await getSolidDataset(docUrl, { fetch: authFetch });
  const thing = getThing(dataset, webId) ?? createThing({ url: webId });
  await saveSolidDatasetAt(docUrl, setThing(dataset, edit(thing)), { fetch: authFetch });
}

export async function readOwnProfile(webId: string): Promise<MemberDeclaration> {
  const docUrl = profileDocOf(webId);
  const res = await readTurtle(docUrl);
  if (!res.ok) throw new Error(`Could not read your profile (${res.status}).`);
  return parseProfile(await res.text(), docUrl, webId);
}

/**
 * Anyone's `foaf:name`, from the document their WebID points into: a card, or
 * an agent's own document (`profile/claude#me`). `null` when there is none or
 * it cannot be read; the caller falls back to the address.
 */
export async function readName(webId: string): Promise<string | null> {
  try {
    const docUrl = profileDocOf(webId);
    const res = await readTurtle(docUrl);
    return res.ok ? parseProfile(await res.text(), docUrl, webId).name : null;
  } catch {
    return null;
  }
}

export const profileEdits = {
  setName: (name: string) => (t: ReturnType<typeof createThing>) => setStringNoLocale(t, FOAF_NAME, name),
  addDelegate: (agent: string) => (t: ReturnType<typeof createThing>) =>
    getUrlAll(t, DELEGATES).includes(agent) ? t : addUrl(t, DELEGATES, agent),
  removeDelegate: (agent: string) => (t: ReturnType<typeof createThing>) => removeUrl(t, DELEGATES, agent),
  join: (group: string) => (t: ReturnType<typeof createThing>) =>
    getUrlAll(t, MEMBER_OF).includes(group) ? t : addUrl(t, MEMBER_OF, group),
  leave: (group: string) => (t: ReturnType<typeof createThing>) => removeUrl(t, MEMBER_OF, group),
  setInbox: (inbox: string) => (t: ReturnType<typeof createThing>) => setUrl(t, INBOX, inbox),
};

/** A load failure that keeps its HTTP status, so the screen can say who can fix it. */
export interface CollectiveLoadError extends Error {
  status?: number;
  address: string;
}

/**
 * Loads a collective from its address: the collective's IRI
 * (`…/collective.ttl#name`, or `…/config.ttl#hyperscope` before; what a
 * profile's `org:memberOf` holds) or just the entry document's URL (what an
 * invitation link carries). A forwarding note is followed once, never a chain.
 */
export async function loadCollective(address: string, hops = 0): Promise<Collective> {
  const docUrl = profileDocOf(address);
  const res = await readTurtle(docUrl);
  if (!res.ok) {
    const err = new Error(`Could not read ${docUrl} (${res.status}).`) as CollectiveLoadError;
    err.status = res.status;
    err.address = address;
    throw err;
  }
  const text = await res.text();
  const expected = address === docUrl ? undefined : address;
  const forward = forwardingTarget(text, docUrl, expected);
  if (forward) {
    if (hops > 0) throw new Error(`${docUrl} forwards again, to ${forward}: a collective is followed one move only.`);
    const moved = await loadCollective(forward, hops + 1);
    return { ...moved, movedFrom: expected ?? docUrl };
  }
  return parseCollectiveConfig(text, docUrl, expected);
}

/**
 * Whether the roster lists this WebID, or `null` if the roster cannot be read
 * — the normal case for an applicant, since only members may read it.
 */
export async function isListed(collective: Collective, webId: string): Promise<boolean | null> {
  const res = await readTurtle(collective.roster);
  if (res.status === 401 || res.status === 403 || res.status === 404) return null;
  if (!res.ok) throw new Error(`Could not read ${collective.roster} (${res.status}).`);
  return parseRoster(await res.text(), collective.roster, collective.group).includes(webId);
}

/**
 * The collective this account runs, if any: an entry file at the root of the
 * signed-in account's own pod (found through `pim:storage`, never guessed
 * from the WebID). Running a collective means signing in as its account.
 *
 * `collective.ttl` first, then `config.ttl` (ADR 006 §10). Both describing a
 * collective is refused: two descriptions of one collective cannot both be
 * authoritative. A `config.ttl` that is only a forwarding note to the
 * `collective.ttl` beside it is what a move leaves behind, and is fine.
 *
 * `null` when there is neither. One that exists but cannot be used throws:
 * that is the collective's owner looking at their own mistake, and they need
 * to see it.
 */
export async function findRunCollective(podUrl: string): Promise<Collective | null> {
  const [entry, before] = ENTRY_FILES.map((f) => new URL(f, podUrl).href);
  const [res, oldRes] = await Promise.all([readTurtle(entry), readTurtle(before)]);
  if (res.ok && oldRes.ok) {
    const forward = forwardingTarget(await oldRes.text(), before);
    if (!forward || profileDocOf(forward) !== entry) {
      throw new Error(
        `This pod has both ${entry} and ${before}, and both describe a collective. Keep collective.ttl, and leave in ` +
          `config.ttl only the line that says where it moved (<#name> owl:sameAs <collective.ttl#name>).`
      );
    }
  }
  for (const [url, r] of [[entry, res], [before, oldRes]] as const) {
    if (r.status === 404) continue;
    if (!r.ok) {
      const err = new Error(`Could not read ${url} (${r.status}).`) as CollectiveLoadError;
      err.status = r.status;
      err.address = url;
      throw err;
    }
    return loadCollective(url);
  }
  return null;
}

/** Counts for the "You run" card. `null` means it could not be read. */
export interface CollectiveSummary {
  members: number | null;
  inboxItems: number | null;
}

export async function summarise(collective: Collective): Promise<CollectiveSummary> {
  const read = async (url: string) => {
    const res = await readTurtle(url);
    return res.ok ? parse(await res.text(), url) : null;
  };
  const [roster, inbox] = await Promise.all([read(collective.roster), read(collective.inbox)]);
  return {
    members: roster ? roster.filter((q) => q.subject.value === collective.group && q.predicate.value === FOAF_MEMBER).length : null,
    inboxItems: inbox
      ? inbox.filter((q) => q.subject.value === collective.inbox && q.predicate.value === NS.ldp + "contains").length
      : null,
  };
}
