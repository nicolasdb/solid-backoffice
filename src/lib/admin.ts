/**
 * Collectives, admin side — solid-kit ADR 006 §2, for the collective's own
 * account: read the inbox, check each requester's profile, accept, refuse,
 * remove. The member side is `collective.ts`.
 *
 * The rules that shape this file:
 *
 * - MEMBERSHIP GRANTS NOTHING. Accepting writes the roster AND, separately,
 *   one per-WebID Read grant on each member-readable resource. Never a group.
 * - ORDER OF WRITES. Accept: roster → grants → `as:Accept` → delete the Join.
 *   Refuse: `as:Reject` → delete the Join. Remove: revoke grants → roster →
 *   `as:Remove`. The Join is deleted last, so a failure halfway leaves the
 *   request on screen and accepting it again finishes the job (every step is
 *   idempotent).
 * - EVERYTHING IS WRITTEN ON THE COLLECTIVE'S OWN POD, except the answer
 *   POSTed to the requester's inbox.
 * - THE ROSTER IS EDITED AS TEXT, conditionally (`updateDocument`), so the
 *   comments a person wrote in it survive. A line this code cannot find in a
 *   form it understands is refused, never rewritten.
 */
import { Parser, type Quad } from "n3";
import { authFetch, discoverOidcIssuer } from "./auth";
import { orNull, readDescriptor } from "./provider";
import { readTurtle } from "./read";
import { NS } from "./vocab";
import { buildAnswer, buildRemove } from "./activity";
import {
  declaredDelegates,
  declaresMembership,
  isNamedBy,
  readCollectiveName,
  readProfile,
  sendToInbox,
  type ProfileReadError,
  type Collective,
  type MemberDeclaration,
  type MembershipState,
} from "./collective";
import { updateDocument } from "./conditional";
import { getAccess, isValidWebId, readAccess, setAgentAccess } from "./acl";
import { exists, slugify } from "./pod";

const RDF_TYPE = NS.rdf + "type";
const FOAF_MEMBER = NS.foaf + "member";
const FOAF_NICK = NS.foaf + "nick";

function parse(turtle: string, base: string): Quad[] {
  return new Parser({ baseIRI: base }).parse(turtle);
}

/* ── Inbox ─────────────────────────────────────────────────────────────── */

/** One message in an inbox. Messages this app does not understand are kept, as "other". */
export interface InboxMessage {
  url: string;
  /** "Undo": a member stopped sharing; `object` is then the folder the announcement named. */
  type: "Join" | "Announce" | "Undo" | "other";
  /** The full `rdf:type` IRI, so an unknown message can still be named. */
  rawType: string | null;
  actor: string | null;
  object: string | null;
  target: string | null;
  summary: string | null;
  published: string | null;
  /** Why the message could not be read or understood; `null` when it could. */
  problem: string | null;
}

export function parseInboxListing(turtle: string, inboxUrl: string): string[] {
  return parse(turtle, inboxUrl)
    .filter((q) => q.subject.value === inboxUrl && q.predicate.value === NS.ldp + "contains")
    .map((q) => q.object.value);
}

function unreadable(url: string, problem: string): InboxMessage {
  return { url, type: "other", rawType: null, actor: null, object: null, target: null, summary: null, published: null, problem };
}

/**
 * Parses one inbox message. The activity is the subject carrying `as:actor`,
 * not `<>`: a POSTed body's relative IRIs resolve differently across servers.
 */
export function parseActivity(turtle: string, url: string): InboxMessage {
  let quads: Quad[];
  try {
    quads = parse(turtle, url);
  } catch (err) {
    return unreadable(url, `Not readable as Turtle: ${err instanceof Error ? err.message : String(err)}`);
  }
  const subject =
    quads.find((q) => q.predicate.value === NS.as + "actor")?.subject.value ??
    quads.find((q) => q.predicate.value === RDF_TYPE)?.subject.value;
  if (!subject) return unreadable(url, "No activity in this message.");

  const one = (predicate: string) =>
    quads.find((q) => q.subject.value === subject && q.predicate.value === predicate)?.object.value ?? null;
  const types = quads.filter((q) => q.subject.value === subject && q.predicate.value === RDF_TYPE).map((q) => q.object.value);
  const undone = (() => {
    // An as:Undo understood here undoes an announcement described in place.
    if (!types.includes(NS.as + "Undo")) return null;
    const inner = quads.find((q) => q.subject.value === subject && q.predicate.value === NS.as + "object")?.object;
    if (!inner || inner.termType !== "BlankNode") return null;
    const of = (p: string) => quads.find((q) => q.subject.equals(inner) && q.predicate.value === p);
    return quads.some((q) => q.subject.equals(inner) && q.predicate.value === RDF_TYPE && q.object.value === NS.as + "Announce")
      ? (of(NS.as + "object")?.object.value ?? null)
      : null;
  })();
  const known = undone ? NS.as + "Undo" : types.find((t) => t === NS.as + "Join" || t === NS.as + "Announce");

  return {
    url,
    type: known ? (known.slice(NS.as.length) as "Join" | "Announce" | "Undo") : "other",
    rawType: known ?? types[0] ?? null,
    actor: one(NS.as + "actor"),
    object: undone ?? one(NS.as + "object"),
    target: one(NS.as + "target"),
    summary: one(NS.as + "summary"),
    published: one(NS.as + "published"),
    problem: null,
  };
}

/**
 * The folders a member shares, from their messages: for each folder, the
 * latest of its announcements and undos says (share, stop, share again).
 * Sharing twice sends two announcements: one folder is listed once.
 */
export function announcedBy(inbox: InboxMessage[], webId: string): string[] {
  const latest = new Map<string, InboxMessage>();
  for (const m of inbox) {
    if ((m.type !== "Announce" && m.type !== "Undo") || m.actor !== webId || !m.object) continue;
    const was = latest.get(m.object);
    if (!was || (m.published ?? "") >= (was.published ?? "")) latest.set(m.object, m);
  }
  return [...latest].filter(([, m]) => m.type === "Announce").map(([folder]) => folder);
}

async function readMessage(url: string): Promise<InboxMessage> {
  try {
    const res = await readTurtle(url);
    if (!res.ok) return unreadable(url, `Could not be read (${res.status}).`);
    const type = res.headers.get("content-type") ?? "";
    if (!/turtle|n-triples|n3/i.test(type)) return unreadable(url, `Not an activity: ${type || "no content type"}.`);
    return parseActivity(await res.text(), url);
  } catch (err) {
    return unreadable(url, err instanceof Error ? err.message : String(err));
  }
}

/** Every message in the collective's inbox, oldest first. Never drops one. */
export async function readInbox(collective: Collective): Promise<InboxMessage[]> {
  return readInboxAt(collective.inbox);
}

/** Any inbox its reader may read: a collective's, or a person's own. Oldest first. */
export async function readInboxAt(inbox: string): Promise<InboxMessage[]> {
  const res = await readTurtle(inbox);
  if (!res.ok) throw new Error(`Could not read the inbox at ${inbox} (${res.status}).`);
  const urls = parseInboxListing(await res.text(), inbox);
  const messages = await Promise.all(urls.map(readMessage));
  return messages.sort((a, b) => (a.published ?? "￿").localeCompare(b.published ?? "￿"));
}

/** A collective's answer that ends a membership or a request: refused, or removed. */
export interface Answer {
  kind: "Reject" | "Remove";
  url: string;
  published: string | null;
  /** The collective's words, when it gave any (`as:summary`). */
  reason: string | null;
}

/**
 * The latest `as:Reject` or `as:Remove` a collective sent to this inbox
 * (`as:target` is the collective). It is what tells a "pending" person that
 * the answer came: the roster, which they cannot read, never says "refused".
 */
export function answerFrom(messages: InboxMessage[], group: string): Answer | null {
  const answers = messages.filter(
    (m) => m.target === group && (m.rawType === NS.as + "Reject" || m.rawType === NS.as + "Remove")
  );
  const last = answers.at(-1);
  return last
    ? { kind: last.rawType!.endsWith("Reject") ? "Reject" : "Remove", url: last.url, published: last.published, reason: last.summary }
    : null;
}

/** Deletes a handled message. Already gone counts as done. */
export async function deleteMessage(url: string): Promise<void> {
  const res = await authFetch(url, { method: "DELETE" });
  if (!res.ok && res.status !== 404) throw new Error(`Could not delete ${url} (${res.status}).`);
}

/* ── People ────────────────────────────────────────────────────────────── */

/** What someone's profile declares, read by the collective. `null` when unreachable. */
export interface Person {
  webId: string;
  profile: MemberDeclaration | null;
  problem: string | null;
}

/**
 * Their profile and the extended documents it links inside its own
 * pim:storage (solid-kit ADR 002 amendment, point 3): a membership declared
 * only in their `profile/about.ttl` counts; one in a document elsewhere does not.
 */
export async function readPerson(webId: string): Promise<Person> {
  try {
    return { webId, profile: await readProfile(webId), problem: null };
  } catch (err) {
    const status = (err as ProfileReadError).status;
    if (status !== undefined) return { webId, profile: null, problem: `Their profile could not be read (${status}).` };
    return { webId, profile: null, problem: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * What an admin should know before accepting. Empty means the two sides agree.
 * A claim from one side only proves nothing (ADR 006 §2).
 */
export function requestFlags(message: InboxMessage, person: Person, collective: Collective): string[] {
  const flags: string[] = [];
  if (!message.object || !isNamedBy(collective, message.object)) {
    flags.push(`This request names another collective: ${message.object ?? "none"}.`);
  }
  if (!person.profile) {
    flags.push("Their profile could not be read, so the request cannot be checked.");
  } else if (!declaresMembership(person.profile, collective)) {
    flags.push(`Their profile does not say they belong to ${collective.name}.`);
  }
  return flags;
}

/** A nick for the roster, from the person's name or their pod's first path segment. */
/**
 * A short name for someone about to be accepted: from their name, else their
 * pod. When another member already holds it (two Nicolas, two WebIDs), the
 * first free `-2`, `-3`…: the nick names a folder, so it must be unique.
 */
export function suggestNick(person: Person, taken: Iterable<string> = []): string {
  return uniqueNick(person.profile?.name ?? new URL(person.webId).pathname.split("/").filter(Boolean)[0] ?? "", taken);
}

/** A nick from any text, the first free one among `taken`. */
export function uniqueNick(from: string, taken: Iterable<string> = []): string {
  const base = slugify(from, "member").slice(0, 37).replace(/-+$/, "");
  const used = new Set(taken);
  if (!used.has(base)) return base;
  let n = 2;
  while (used.has(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}

/* ── Roster ────────────────────────────────────────────────────────────── */

export interface RosterEntry {
  webId: string;
  nick: string | null;
}

/** Everyone the roster lists, with their nick. Also nicks of people no longer listed. */
export function parseRosterEntries(turtle: string, rosterUrl: string, group: string): {
  members: RosterEntry[];
  nicks: Map<string, string>;
} {
  const quads = parse(turtle, rosterUrl);
  const nicks = new Map(quads.filter((q) => q.predicate.value === FOAF_NICK).map((q) => [q.subject.value, q.object.value]));
  const members = quads
    .filter((q) => q.subject.value === group && q.predicate.value === FOAF_MEMBER)
    .map((q) => ({ webId: q.object.value, nick: nicks.get(q.object.value) ?? null }));
  return { members, nicks };
}

/** An error carrying a code the screen can act on. */
export interface AdminError extends Error {
  code: "nick-taken" | "bad-nick" | "bad-webid" | "not-representable" | "acl-inherited";
}

function adminError(code: AdminError["code"], message: string): AdminError {
  return Object.assign(new Error(message), { code });
}

/** A nick ends up in paths (`depots/<nick>/`): plain lowercase segments only. */
export function isValidNick(nick: string): boolean {
  return /^[a-z0-9][a-z0-9-]{0,39}$/.test(nick);
}

/**
 * Adds a member to the roster text: a `foaf:member` line and, unless the
 * person already has one, a `foaf:nick` line. A nick is never changed once
 * used, so a returning member keeps theirs. Returns the text unchanged when
 * already listed. Pure, so `updateDocument` may call it again on a 412.
 */
export function addMemberText(current: string, rosterUrl: string, group: string, webId: string, nick: string): string {
  if (!isValidWebId(webId)) throw adminError("bad-webid", `Not a valid WebID: ${webId}`);
  const { members, nicks } = parseRosterEntries(current, rosterUrl, group);
  if (members.some((m) => m.webId === webId)) return current;

  const lines = [`<${group}> <${FOAF_MEMBER}> <${webId}> .`];
  if (!nicks.has(webId)) {
    if (!isValidNick(nick)) throw adminError("bad-nick", `"${nick}" cannot be used: lowercase letters, digits and dashes only.`);
    const holder = [...nicks].find(([, n]) => n === nick)?.[0];
    if (holder) throw adminError("nick-taken", `The nick "${nick}" is already used by ${holder}.`);
    lines.push(`<${webId}> <${FOAF_NICK}> "${nick}" .`);
  }
  const sep = current === "" || current.endsWith("\n") ? "" : "\n";
  return current + sep + lines.join("\n") + "\n";
}

/**
 * Removes a member's `foaf:member` line, keeping everything else (comments,
 * their nick). A line is removed only if, read on its own with the document's
 * prefixes, it says exactly that one triple; anything else is refused.
 */
export function removeMemberText(current: string, rosterUrl: string, group: string, webId: string): string {
  const lines = current.split("\n");
  const prefixes = lines.filter((l) => /^\s*(@prefix|@base|PREFIX|BASE)\b/i.test(l)).join("\n");
  const isThatLine = (line: string): boolean => {
    if (!line.trim() || line.trim().startsWith("#") || /^\s*(@prefix|@base|PREFIX|BASE)\b/i.test(line)) return false;
    try {
      const quads = parse(`${prefixes}\n${line}`, rosterUrl);
      return (
        quads.length === 1 &&
        quads[0].subject.value === group &&
        quads[0].predicate.value === FOAF_MEMBER &&
        quads[0].object.value === webId
      );
    } catch {
      return false;
    }
  };
  const kept = lines.filter((l) => !isThatLine(l));
  const next = kept.join("\n");
  if (parseRosterEntries(next, rosterUrl, group).members.some((m) => m.webId === webId)) {
    throw adminError(
      "not-representable",
      `${webId} is listed in a form this app cannot edit safely (several statements on one line, for example). ` +
        "Nothing was changed; remove the line by hand."
    );
  }
  return next;
}

export async function addToRoster(collective: Collective, webId: string, nick: string): Promise<void> {
  await updateDocument(collective.roster, (text) => addMemberText(text, collective.roster, collective.group, webId, nick));
}

export async function removeFromRoster(collective: Collective, webId: string): Promise<void> {
  await updateDocument(collective.roster, (text) => removeMemberText(text, collective.roster, collective.group, webId));
}

/** The roster, read by its owner. */
export async function readRoster(collective: Collective): Promise<ReturnType<typeof parseRosterEntries>> {
  const res = await readTurtle(collective.roster);
  if (!res.ok) throw new Error(`Could not read the roster at ${collective.roster} (${res.status}).`);
  return parseRosterEntries(await res.text(), collective.roster, collective.group);
}

/* ── Grants ────────────────────────────────────────────────────────────── */

/**
 * Where a member holds Read, one WebID at a time (ADR 006 §5): the roster,
 * and the shared containers once they exist. Relative to the collective's
 * entry file. This list is the layout before (ADR 006 §10), beside a
 * `config.ttl`; MEMBER_READ_COLLECTIVE is the one beside a `collective.ttl`. `depots/` and `confrontations/` are
 * also what the collective's graph shows a member (pocpod0 `graph_query`):
 * the graph never shows more than the pod lets them read.
 */
export const MEMBER_READ_OPTIONAL = ["depots/", "confrontations/", "chantiers/", "briefs/", "principles/"];

/**
 * The same beside a `collective.ttl` (ADR 006 §10): `collective/` first, whose
 * `acl:default` gives Read to everything inside that has no rules of its
 * own, then the folders someone writes, which need rules of their own (WAC
 * gives a folder one inherited rule set or its own, never a mix).
 */
export const MEMBER_READ_COLLECTIVE = [
  "collective/",
  "collective/snapshots/",
  "collective/confrontations/",
  "collective/actions/",
  "collective/briefs/",
  "collective/principles/",
];

/**
 * The folders above that apply to this collective. They exist for the
 * agent's pipeline (snapshots, confrontations, its procedures), which runs
 * only on what members share: a membership-only collective (no
 * `sc:feature sc:Sharing`, ADR 006 §7) grants its members Read on the roster
 * alone, whatever folders its pod happens to hold.
 */
function memberFolders(collective: Collective): string[] {
  // Beside a collective.ttl the roster follows collective/'s rules, so
  // granting there is what lets a member read it, sharing or not.
  if (!collective.sharing) return collective.layout === "collective" ? ["collective/"] : [];
  return collective.layout === "collective" ? MEMBER_READ_COLLECTIVE : MEMBER_READ_OPTIONAL;
}

/**
 * Who reads as this member: the member, and each agent their own profile
 * declares with `acl:delegates`, one WebID per grant (ADR 006 §2). An agent
 * acts for its human, in the pod and in the collective's graph.
 */
export function readersOf(person: Person): string[] {
  const delegates = person.profile ? declaredDelegates(person.profile) : [];
  return [person.webId, ...delegates.filter((d) => d !== person.webId && isValidWebId(d))];
}

/**
 * Where this collective's invitation should point: the backoffice its own
 * provider names (`apps.backoffice.url` in the issuer's descriptor), the
 * issuer being the one `owner`'s WebID declares. Null when there is none,
 * for any reason: the link then uses the app being viewed.
 */
export async function inviteBase(owner: string): Promise<string | null> {
  return orNull((async () => (await readDescriptor(await discoverOidcIssuer(owner)))?.backoffice ?? null)());
}

/**
 * Names for the messages' addresses, so the words read "Amina shared a
 * folder", not a WebID. Each distinct actor's profile (foaf:name), and the
 * collective named by an Accept or a Move (its public collective.ttl), are
 * read at once through the display cache. Anything that cannot be read is
 * left out: the caller falls back to the short address. Never throws.
 */
export async function readInboxNames(messages: InboxMessage[], known = new Map<string, string>()): Promise<Map<string, string>> {
  const names = new Map(known);
  const wanted = new Set<string>();
  const groups = new Set<string>();
  for (const m of messages) {
    if (m.problem) continue;
    if (m.actor && !names.has(m.actor)) wanted.add(m.actor);
    const isGroupMessage = m.rawType === NS.as + "Accept" || m.rawType === NS.as + "Move";
    if (isGroupMessage && m.target && !names.has(m.target)) groups.add(m.target);
  }
  await Promise.all([
    ...[...wanted].map(async (webId) => {
      try {
        const name = (await readProfile(webId)).name?.trim();
        if (name) names.set(webId, name);
      } catch {
        /* unreadable: the short address stays */
      }
    }),
    ...[...groups].map(async (iri) => {
      const name = await readCollectiveName(iri);
      if (name) names.set(iri, name);
    }),
  ]);
  return names;
}

/**
 * The resources to grant on, checked BEFORE any write: each must have its own
 * `.acl`. Writing one where it is inherited would replace inheritance and
 * silently drop every other grant (the agent's, for example).
 */
export async function memberReadTargets(collective: Collective, owner: string): Promise<string[]> {
  const optional = memberFolders(collective).map((p) => new URL(p, collective.configUrl).href);
  const present = await Promise.all(optional.map(exists));
  const targets = [collective.roster, ...optional.filter((_, i) => present[i])];
  // In the collective/ layout, what only reads may follow collective/'s
  // acl:default: granting there covers it, so it is skipped, not refused.
  // collective/ itself must have rules of its own.
  const home = collective.layout === "collective" ? new URL("collective/", collective.configUrl).href : null;
  const kept: string[] = [];
  for (const target of targets) {
    const access = await getAccess(target, owner);
    if (access.inherited && home && target !== home && target.startsWith(home)) continue;
    kept.push(target);
    if (access.inherited) {
      throw adminError(
        "acl-inherited",
        `${target} has no access rules of its own. Give it an .acl first ` +
          "(docs/how-to/set-up-a-collective.md), so granting one member does not remove the others' access."
      );
    }
  }
  return kept;
}

/** Folders written at once: each `.acl` is its own conditional write, so different folders do not meet. */
const AT_ONCE = 4;

/**
 * Grants Read on every target to each reader, in the order given (the person
 * first, then their agents). Different targets are written at once, up to
 * AT_ONCE; the readers of one target one after the other, so the same
 * `.acl` is never written twice at the same moment. `onStep(done, total)`
 * is called after each write. Stops starting new work after a failure and
 * throws the first one.
 */
export async function grantMemberReads(
  targets: string[],
  owner: string,
  readers: string[],
  onStep?: (done: number, total: number) => void
): Promise<void> {
  const total = targets.length * readers.length;
  let done = 0;
  let next = 0;
  let failure: unknown = null;
  const worker = async () => {
    while (failure === null && next < targets.length) {
      const target = targets[next++];
      try {
        for (const reader of readers) {
          await setAgentAccess(target, owner, reader, ["read"]);
          onStep?.(++done, total);
        }
      } catch (err) {
        failure ??= err;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, targets.length) }, worker));
  if (failure !== null) throw failure;
}

export async function grantMemberRead(targets: string[], owner: string, webId: string): Promise<void> {
  await grantMemberReads(targets, owner, [webId]);
}

export async function revokeMemberRead(targets: string[], owner: string, webId: string): Promise<void> {
  for (const target of targets) await setAgentAccess(target, owner, webId, []);
}

/* ── The handshake, collective side ────────────────────────────────────── */

export interface Outcome {
  /** Whether the answer reached the person's inbox. `false`: they have none. */
  answered: boolean;
  /** Set when the ideas folder exists but has no rules of its own, so they were not given access to it. */
  ideasSkipped?: boolean;
}

/**
 * Accept: roster → grants → `as:Accept` → delete the Join. Every step is safe
 * to repeat, so a request left on screen by a failure is finished by
 * accepting it again.
 */
export async function accept(
  collective: Collective,
  owner: string,
  join: InboxMessage,
  person: Person,
  nick: string
): Promise<Outcome> {
  if (!join.actor || join.actor !== person.webId) throw new Error("This request has no sender to accept.");
  const targets = await memberReadTargets(collective, owner);
  // Without rules of its own the folder is left alone: it must not stop someone from joining.
  const ideas = await integratorAccess(collective, owner);
  await addToRoster(collective, person.webId, nick);
  await grantMemberReads(targets, owner, readersOf(person));
  // Someone who can already add keeps what they have: it may be more than Read and Append.
  if (ideas && !ideas.inherited && !ideas.canAdd(person.webId)) await grantIntegrator(ideas.folder, owner, person.webId);
  const inbox = person.profile?.inbox ?? null;
  if (inbox) await sendToInbox(inbox, buildAnswer("Accept", owner, join.url, collective.group));
  await deleteMessage(join.url);
  return { answered: inbox !== null, ...(ideas?.inherited ? { ideasSkipped: true } : {}) };
}

/* ── The integrator's folder, and the invite that accepts ahead ────────── */

/** Where members write their ideas (`integrator/`, beside the collective's description). */
export function integratorFolder(collective: Pick<Collective, "configUrl">): string {
  return new URL("integrator/", new URL("./", collective.configUrl)).href;
}

/** The integrator's folder and who may add to it (Read and Append), or null when the pod has no such folder. */
async function integratorAccess(
  collective: Pick<Collective, "configUrl">,
  owner: string
): Promise<{ folder: string; inherited: boolean; canAdd: (webId: string) => boolean } | null> {
  const folder = integratorFolder(collective);
  if (!(await exists(folder))) return null;
  const { inherited, inherits } = await getAccess(folder, owner);
  // What the folder passes on: the ideas are inside it, in ideas/.
  const canAdd = (webId: string) =>
    inherits.agents.some((a) => a.webId === webId && a.modes.includes("read") && (a.modes.includes("append") || a.modes.includes("write")));
  return { folder, inherited, canAdd };
}

/**
 * The integrator's folder when the pod has one, checked BEFORE any write: it
 * must have rules of its own, or granting one person would replace what it
 * inherits. Null when there is no such folder: nothing to grant, no error.
 */
export async function integratorTarget(collective: Pick<Collective, "configUrl">, owner: string): Promise<string | null> {
  const ideas = await integratorAccess(collective, owner);
  if (!ideas) return null;
  const { folder } = ideas;
  if (ideas.inherited) {
    throw adminError(
      "acl-inherited",
      `${folder} has no access rules of its own. Give it an .acl first (docs/how-to/set-up-a-collective.md), so granting one member does not remove the others' access.`
    );
  }
  return folder;
}

/**
 * One person's rule on the integrator's folder: Read and Append, on it and
 * on everything under it (`acl:accessTo` and `acl:default`). Append lets
 * them add a row, never change or delete one: no Write, no Control, and
 * never a group (ADR 006 §2). Every other rule there is kept.
 */
export async function grantIntegrator(folder: string, owner: string, webId: string): Promise<void> {
  await setAgentAccess(folder, owner, webId, ["read", "append"]);
}

/** What `acceptAhead` checked before the invite was sent, and needs to write after it. */
export interface AheadPlan {
  targets: string[];
  integrator: string | null;
}

/** Every refusal that can be foreseen, before an account exists. */
export async function planAhead(collective: Collective, owner: string): Promise<AheadPlan> {
  return { targets: await memberReadTargets(collective, owner), integrator: await integratorTarget(collective, owner) };
}

/**
 * The owner's half of `accept()` for someone invited by email, who has not
 * asked yet: roster, reads, then the integrator rule. The same order as
 * `accept`, so accepting their request later finds all of it done. `local`
 * (the email's part before the @) names their folder when they have no nick.
 */
export async function acceptAhead(collective: Collective, owner: string, webId: string, local: string, plan: AheadPlan): Promise<void> {
  await updateDocument(collective.roster, (text) => {
    const { nicks } = parseRosterEntries(text, collective.roster, collective.group);
    return addMemberText(text, collective.roster, collective.group, webId, nicks.get(webId) ?? uniqueNick(local, nicks.values()));
  });
  await grantMemberReads(plan.targets, owner, [webId]);
  if (plan.integrator) await grantIntegrator(plan.integrator, owner, webId);
}

/** Refuse: `as:Reject` (with the reason, when given) → delete the Join. Nothing is written to the roster. */
export async function refuse(collective: Collective, owner: string, join: InboxMessage, person: Person, reason?: string): Promise<Outcome> {
  const inbox = person.profile?.inbox ?? null;
  if (inbox) await sendToInbox(inbox, buildAnswer("Reject", owner, join.url, collective.group, undefined, reason));
  await deleteMessage(join.url);
  return { answered: inbox !== null };
}

/**
 * Remove: revoke grants (theirs, then their agents') → roster → `as:Remove`.
 * Grants go first, so a failure never leaves someone off the roster who can
 * still read it. The nick stays (it is used in paths), and nothing already
 * collected is deleted (J5). Only the agents their profile declares today are
 * revoked: one they dropped earlier keeps its grant until removed by hand.
 */
export async function removeMember(collective: Collective, owner: string, person: Person, reason?: string): Promise<Outcome> {
  const targets = await memberReadTargets(collective, owner);
  const ideas = await integratorAccess(collective, owner);
  for (const reader of readersOf(person)) await revokeMemberRead(targets, owner, reader);
  if (ideas && !ideas.inherited) await setAgentAccess(ideas.folder, owner, person.webId, []);
  await removeFromRoster(collective, person.webId);
  const inbox = person.profile?.inbox ?? null;
  if (inbox) await sendToInbox(inbox, buildRemove(owner, person.webId, collective.group, undefined, reason));
  return { answered: inbox !== null };
}

/* ── Members, both sides ───────────────────────────────────────────────── */

export interface MemberView extends Person {
  nick: string | null;
  /** From both sides; "unknown" when their profile cannot be read. */
  state: MembershipState;
  /**
   * Whether the roster's rules grant them Read: its own `.acl`, or in the
   * collective/ layout the rules of collective/ it follows. `false`: accepting
   * was not finished.
   */
  canReadRoster: boolean;
  /**
   * Where they, or an agent their profile declares, cannot read yet (paths
   * from the pod root): an agent added after they were accepted, or a folder
   * created since. Only folders with rules of their own are checked. For
   * `integrator/` (`IDEAS`), where the person themselves cannot add an idea.
   */
  missing: string[];
  /** Folders they announced. Only their pod can say whether the grant still holds. */
  announced: string[];
}

/** The ideas folder's path, as it appears in `missing`. */
export const IDEAS = "integrator/";

export function memberState(person: Person, collective: string | Pick<Collective, "group" | "movedFrom">): MembershipState {
  if (!person.profile) return "unknown";
  return declaresMembership(person.profile, collective) ? "member" : "left";
}

/**
 * `messages` may still be on its way: only the announced folders need it, so
 * the profiles are read meanwhile. `roster` is passed when the caller has
 * already read it, so it is not read twice.
 */
export async function readMembers(
  collective: Collective,
  owner: string,
  messages: InboxMessage[] | Promise<InboxMessage[]>,
  roster?: Promise<ReturnType<typeof parseRosterEntries>>
): Promise<MemberView[]> {
  const entries = (roster ?? readRoster(collective)).then((r) => r.members);
  const people = entries.then((members) => Promise.all(members.map((entry) => readPerson(entry.webId))));
  const [members, access, folders, ideas, persons, inbox] = await Promise.all([
    entries,
    rosterAccess(collective, owner),
    folderReaders(collective, owner),
    integratorAccess(collective, owner).catch(() => null),
    people,
    messages,
  ]);
  const readers = readersIn(access);
  const everywhere = [{ path: collective.roster.slice(new URL("./", collective.configUrl).href.length), readers }, ...folders];
  return members.map((entry, i) => ({
    ...persons[i],
    nick: entry.nick,
    state: memberState(persons[i], collective),
    canReadRoster: readers.has(entry.webId) || entry.webId === owner,
    missing:
      entry.webId === owner
        ? []
        : [
            ...everywhere.filter((t) => readersOf(persons[i]).some((r) => !t.readers.has(r))).map((t) => t.path),
            ...(ideas && !ideas.inherited && !ideas.canAdd(entry.webId) ? [IDEAS] : []),
          ],
    announced: announcedBy(inbox, entry.webId),
  }));
}

/**
 * The rules the roster follows. In the collective/ layout members.ttl has no
 * `.acl` of its own: accepting grants Read on collective/, which it inherits.
 */
async function rosterAccess(collective: Collective, owner: string): Promise<{ agents: { webId: string; modes: string[] }[] }> {
  const own = await readAccess(collective.roster, owner);
  if (!own.inherited || collective.layout !== "collective") return own;
  return readAccess(new URL("collective/", collective.configUrl).href, owner);
}

function readersIn(access: { agents: { webId: string; modes: string[] }[] }): Set<string> {
  return new Set(access.agents.filter((a) => a.modes.includes("read")).map((a) => a.webId));
}

/** Who can read each shared folder that exists and has rules of its own. One that cannot be read is skipped. */
async function folderReaders(collective: Collective, owner: string): Promise<{ path: string; readers: Set<string> }[]> {
  const found = await Promise.all(
    memberFolders(collective).map(async (path) => {
      const url = new URL(path, collective.configUrl).href;
      try {
        if (!(await exists(url))) return null;
        const access = await readAccess(url, owner);
        return access.inherited ? null : { path, readers: readersIn(access) };
      } catch {
        return null;
      }
    })
  );
  return found.filter((f): f is { path: string; readers: Set<string> } => f !== null);
}

export type DropCheck = { ok: true } | { ok: false; waiting: string[] };

/** Every member but the owner has a readable profile naming the new address exactly. */
export function dropNoteCheck(collective: Collective, owner: string, members: MemberView[]): DropCheck {
  const waiting = members
    .filter((m) => m.webId !== owner && !m.profile?.memberOf.includes(collective.group))
    .map((m) => m.profile?.name ?? m.webId);
  return waiting.length ? { ok: false, waiting } : { ok: true };
}

