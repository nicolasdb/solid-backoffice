/**
 * WAC access rules, read with a real Turtle parser and written as hand-written
 * Turtle (solid-kit ADR 003).
 *
 * Ported from pocpod0/backoffice/pod-api.js, which found out the hard way that
 * `universalAccess` writes container grants without `acl:default`. The four
 * load-bearing details from that ADR are all here, and each is tested:
 *
 * 1. The target is resolved explicitly. From `<file>.acl`, a relative `./`
 *    is the PARENT CONTAINER, so a file's target is `./<name>`, never `./`.
 * 2. The owner block is always re-emitted with Read, Write and Control.
 * 3. An authorization this module does not understand is a refusal, not a
 *    rewrite — rewriting would silently delete someone's grant.
 * 4. WebIDs are validated before they are spliced into Turtle.
 *
 * Two things changed from the old code, on purpose:
 *
 * - The `.acl` location comes from the `Link: rel="acl"` header, as the spec
 *   says, not from appending ".acl". It happens to be the same on CSS today.
 * - Writes are conditional (`If-Match` / `If-None-Match`). The backoffice is not
 *   the only ACL writer: the MCP connector's grant tool and CSS itself write
 *   them too, and an unconditional PUT would erase their change unseen.
 *
 * WAC only. ACP (`.acr`) is a different model; see ADR 003 before the switch.
 */
import { Parser, type Quad } from "n3";
import { authFetch } from "./auth";
import { readWithEtag, writeIfMatch, type ConditionalError } from "./conditional";
import { readTurtle } from "./read";
import { advertisesStorageType } from "./pod";

const ACL = "http://www.w3.org/ns/auth/acl#";
const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
export const FOAF_AGENT = "http://xmlns.com/foaf/0.1/Agent";
export const AUTHENTICATED = ACL + "AuthenticatedAgent";

export type Mode = "read" | "append" | "write" | "control";
export const MODES: readonly Mode[] = ["read", "append", "write", "control"];

const MODE_IRI: Record<Mode, string> = {
  read: ACL + "Read",
  append: ACL + "Append",
  write: ACL + "Write",
  control: ACL + "Control",
};
const IRI_MODE = new Map(Object.entries(MODE_IRI).map(([m, iri]) => [iri, m as Mode]));

export interface AgentGrant {
  webId: string;
  modes: Mode[];
}

/** What a resource's own `.acl` says, in the terms this module understands. */
export interface AccessRules {
  /** Named agents other than the owner. */
  agents: AgentGrant[];
  /** `acl:agentClass foaf:Agent` — anyone, signed in or not. */
  public: Mode[];
  /** `acl:agentClass acl:AuthenticatedAgent` — anyone signed in. Inboxes use it. */
  authenticated: Mode[];
  /**
   * Authorizations this module cannot represent: groups, origins, unknown
   * classes or modes, or targets other than this resource. Non-empty means
   * READ-ONLY: `setAgentAccess` refuses rather than drop them on rewrite.
   */
  unknown: string[];
  /**
   * Grants on a container that lacked `acl:default` (universalAccess writes
   * them so, and CSS a pod root's public Read). They cover the folder but none
   * of its contents, and saving keeps them that way (`insideAfter`).
   */
  folderOnly: string[];
  /**
   * What reaches the folder's contents: only authorizations with
   * `acl:default`. A pod root's public Read is written without it on CSS, so
   * the root is public and what is inside is not. Empty on a file.
   */
  inherits: Pick<AccessRules, "agents" | "public" | "authenticated">;
  /** A folder's rules give you Read and Control of what is inside: without that, nothing there may follow them. */
  ownerInside: boolean;
}

/** Rules to write. Without `inherits`, all of them reach a folder's contents too. */
export type RulesToWrite = Pick<AccessRules, "agents" | "public" | "authenticated"> & Partial<Pick<AccessRules, "inherits">>;

export interface ResourceAccess extends AccessRules {
  aclUrl: string;
  /** Its own `.acl` as written; null without one, or when read for showing. */
  turtle: string | null;
  /** No own `.acl`: the rules come from a parent. Not the same as "no access". */
  inherited: boolean;
  etag: string | null;
}

/**
 * Accepts only an http(s) URL with nothing that could close the `<…>` token it
 * is spliced into. Rejects rather than sanitizes: a "cleaned" WebID is a
 * different identity, granted access nobody asked for.
 */
export function isValidWebId(value: string): boolean {
  if (!/^https?:\/\/[^\s<>"{}|\\^`]+$/.test(value)) return false;
  try {
    new URL(value);
    return true;
  } catch {
    return false;
  }
}

/** The `rel="acl"` target of a Link header, resolved against the resource. */
export function aclUrlFromLink(linkHeader: string | null, resourceUrl: string): string | null {
  if (!linkHeader) return null;
  for (const entry of linkHeader.match(/<[^>]*>[^,]*/g) ?? []) {
    const target = entry.match(/^<([^>]*)>/)?.[1];
    if (target !== undefined && /rel\s*=\s*"?acl"?(\s|;|$|")/i.test(entry)) {
      return new URL(target, resourceUrl).href;
    }
  }
  return null;
}

function emptyRules(): AccessRules {
  return { agents: [], public: [], authenticated: [], unknown: [], folderOnly: [], inherits: { agents: [], public: [], authenticated: [] }, ownerInside: false };
}

function sortModes(modes: Iterable<Mode>): Mode[] {
  const set = new Set(modes);
  return MODES.filter((m) => set.has(m));
}

/**
 * Parses an `.acl` document. The owner's own authorizations are dropped from
 * `agents`: the owner block is re-emitted on every write regardless (rule 2).
 */
export function parseAcl(
  turtle: string,
  aclUrl: string,
  resourceUrl: string,
  ownerWebId: string
): AccessRules {
  const quads: Quad[] = new Parser({ baseIRI: aclUrl }).parse(turtle);
  const bySubject = new Map<string, Quad[]>();
  for (const q of quads) {
    const list = bySubject.get(q.subject.value) ?? [];
    list.push(q);
    bySubject.set(q.subject.value, list);
  }

  const rules = emptyRules();
  const agentModes = new Map<string, Set<Mode>>();
  const pub = new Set<Mode>();
  const auth = new Set<Mode>();
  const inhAgents = new Map<string, Set<Mode>>();
  const inhPub = new Set<Mode>();
  const inhAuth = new Set<Mode>();
  const mineInside = new Set<string>();
  const isContainer = resourceUrl.endsWith("/");

  for (const [subject, props] of bySubject) {
    const isAuthorization = props.some(
      (q) => q.predicate.value === RDF_TYPE && q.object.value === ACL + "Authorization"
    );
    if (!isAuthorization) continue;

    const values = (p: string) => props.filter((q) => q.predicate.value === ACL + p);
    const accessTo = values("accessTo").map((q) => q.object.value);
    const defaults = values("default").map((q) => q.object.value);
    const agents = values("agent").map((q) => q.object.value);
    const classes = values("agentClass").map((q) => q.object.value);
    const modeIris = values("mode").map((q) => q.object.value);
    const modes = modeIris.map((iri) => IRI_MODE.get(iri));

    const names = (p: string, iri: string) => values(p).some((q) => q.object.termType === "NamedNode" && q.object.value === iri);
    if (isContainer && names("agent", ownerWebId) && names("default", resourceUrl) && !values("origin").length) modeIris.forEach((m) => mineInside.add(m));

    const understood =
      // An address in quotes, a list or a blank node grants nothing on the server.
      props.every((q) => q.object.termType === "NamedNode" || !(q.predicate.value.startsWith(ACL) || q.predicate.value === RDF_TYPE)) &&
      values("agentGroup").length === 0 &&
      values("origin").length === 0 &&
      values("accessToClass").length === 0 &&
      values("defaultForNew").length === 0 &&
      accessTo.length === 1 &&
      accessTo[0] === resourceUrl &&
      defaults.every((d) => d === resourceUrl) &&
      (isContainer || defaults.length === 0) &&
      classes.every((c) => c === FOAF_AGENT || c === AUTHENTICATED) &&
      agents.length + classes.length > 0 &&
      modes.length > 0 &&
      modes.every((m) => m !== undefined);

    if (!understood) {
      rules.unknown.push(subject);
      continue;
    }
    if (isContainer && defaults.length === 0) rules.folderOnly.push(subject);

    for (const agent of agents) {
      if (agent === ownerWebId) continue;
      const set = agentModes.get(agent) ?? new Set<Mode>();
      modes.forEach((m) => set.add(m!));
      agentModes.set(agent, set);
    }
    for (const c of classes) {
      const target = c === FOAF_AGENT ? pub : auth;
      modes.forEach((m) => target.add(m!));
    }
    if (isContainer && defaults.length > 0) {
      for (const agent of agents) {
        if (agent === ownerWebId) continue;
        const set = inhAgents.get(agent) ?? new Set<Mode>();
        modes.forEach((m) => set.add(m!));
        inhAgents.set(agent, set);
      }
      for (const c of classes) modes.forEach((m) => (c === FOAF_AGENT ? inhPub : inhAuth).add(m!));
    }
  }

  rules.agents = [...agentModes].map(([webId, set]) => ({ webId, modes: sortModes(set) }));
  rules.ownerInside = [MODE_IRI.read, MODE_IRI.control].every((m) => mineInside.has(m));
  rules.public = sortModes(pub);
  rules.authenticated = sortModes(auth);
  rules.inherits = {
    agents: [...inhAgents].map(([webId, set]) => ({ webId, modes: sortModes(set) })),
    public: sortModes(inhPub),
    authenticated: sortModes(inhAuth),
  };
  return rules;
}

/**
 * How the resource is named from inside its `.acl` (rule 1).
 *
 * Relative when the ACL sits beside the resource, so a copied pod keeps its
 * rules; absolute otherwise, because a relative guess against an ACL stored
 * elsewhere would point at the wrong thing.
 */
export function aclTarget(resourceUrl: string, aclUrl: string): string {
  const dir = new URL("./", aclUrl).href;
  if (resourceUrl === dir) return "./";
  if (resourceUrl.startsWith(dir)) {
    const rest = resourceUrl.slice(dir.length);
    // A file directly in the ACL's folder: "./name". Never "./" — that is the
    // folder itself, and would grant the whole folder instead of one file.
    if (rest && !rest.slice(0, -1).includes("/")) return "./" + rest;
  }
  return resourceUrl;
}

/**
 * Writes the whole `.acl` document. Refuses invalid WebIDs (rule 4). Modes that
 * `rules.inherits` leaves out get a block of their own, without `acl:default`.
 */
export function serializeAcl(
  resourceUrl: string,
  aclUrl: string,
  ownerWebId: string,
  rules: RulesToWrite
): string {
  for (const id of [ownerWebId, ...rules.agents.map((a) => a.webId)]) {
    if (!isValidWebId(id)) throw new Error(`Not a valid WebID: ${id}`);
  }
  const target = aclTarget(resourceUrl, aclUrl);
  const isContainer = resourceUrl.endsWith("/");
  const modeList = (modes: Mode[]) =>
    sortModes(modes).map((m) => "acl:" + m[0].toUpperCase() + m.slice(1)).join(", ");

  const block = (id: string, who: string, modes: Mode[], inside = isContainer) =>
    [
      `<#${id}>`,
      "    a acl:Authorization;",
      `    ${who};`,
      `    acl:accessTo <${target}>;`,
      ...(inside ? [`    acl:default <${target}>;`] : []),
      `    acl:mode ${modeList(modes)}.`,
    ].join("\n");
  const grant = (id: string, who: string, modes: Mode[], inside: Mode[] = modes) => {
    const [reach, stay] = isContainer ? [modes.filter((m) => inside.includes(m)), modes.filter((m) => !inside.includes(m))] : [modes, []];
    if (reach.length > 0) blocks.push(block(id, who, reach));
    if (stay.length > 0) blocks.push(block(`${id}-folder-only`, who, stay, false));
  };

  const blocks = [
    "@prefix acl: <http://www.w3.org/ns/auth/acl#>.\n@prefix foaf: <http://xmlns.com/foaf/0.1/>.",
    // Rule 2: never lock yourself out.
    block("owner", `acl:agent <${ownerWebId}>`, ["read", "write", "control"]),
  ];
  rules.agents
    .filter((a) => a.webId !== ownerWebId && a.modes.length > 0)
    .forEach((a, i) => grant(`grant${i}`, `acl:agent <${a.webId}>`, a.modes, rules.inherits && modesOf(rules.inherits.agents, a.webId)));
  grant("authenticated", "acl:agentClass acl:AuthenticatedAgent", rules.authenticated, rules.inherits?.authenticated);
  grant("public", "acl:agentClass foaf:Agent", rules.public, rules.inherits?.public);
  return blocks.join("\n\n") + "\n";
}

function modesOf(agents: AgentGrant[], webId: string): Mode[] {
  return agents.find((a) => a.webId === webId)?.modes ?? [];
}

/** Whether `rules` name `webId` with all of `modes` on `url` and, for a folder, on what is inside. */
export function reaches(rules: RulesToWrite, url: string, webId: string, modes: Mode[]): boolean {
  const both = url.endsWith("/") && rules.inherits ? [rules, rules.inherits] : [rules];
  return both.every((r) => modes.every((m) => modesOf(r.agents, webId).includes(m)));
}

/** What an action asks for by name: it reaches inside even for someone who had it on the folder only. */
export type Asked = Partial<Pick<AccessRules, "agents" | "public">>;

/**
 * What reaches a folder's contents once `next` replaces `current`: a mode
 * someone had on the folder only stays there unless `asked` for; one they did
 * not have reaches inside too.
 */
export function insideAfter(current: RulesToWrite & Pick<AccessRules, "inherits">, next: RulesToWrite, asked: Asked = {}): AccessRules["inherits"] {
  const kept = (now: Mode[], here: Mode[], inside: Mode[], want: Mode[] = []) => now.filter((m) => !here.includes(m) || inside.includes(m) || want.includes(m));
  return {
    agents: next.agents.map(({ webId, modes }) => ({
      webId,
      modes: kept(modes, modesOf(current.agents, webId), modesOf(current.inherits.agents, webId), modesOf(asked.agents ?? [], webId)),
    })),
    public: kept(next.public, current.public, current.inherits.public, asked.public),
    authenticated: kept(next.authenticated, current.authenticated, current.inherits.authenticated),
  };
}

/**
 * Where each resource's `.acl` lives, from its `Link: rel="acl"` header. The
 * location of a resource's ACL does not change, so it is asked once per
 * session (a HEAD is a round trip on every share check otherwise). Whether
 * the `.acl` exists is never kept: that is read each time. Memory only.
 */
const aclLocations = new Map<string, string>();

/** The `.acl` address of a resource; `fresh` asks the server even if known. */
export async function aclLocation(resourceUrl: string, fresh = false): Promise<string> {
  const known = aclLocations.get(resourceUrl);
  if (known && !fresh) return known;
  const head = await authFetch(resourceUrl, { method: "HEAD" });
  if (!head.ok) {
    aclLocations.delete(resourceUrl);
    const err = new Error(`Could not reach ${resourceUrl} (${head.status}).`) as ConditionalError;
    err.status = head.status;
    throw err;
  }
  const aclUrl = aclUrlFromLink(head.headers.get("link"), resourceUrl);
  if (!aclUrl) throw new Error(`${resourceUrl} advertises no access-control document.`);
  aclLocations.set(resourceUrl, aclUrl);
  return aclUrl;
}

/** Forgets the ACL locations of a resource and everything under it (after a delete or move). */
export function forgetAclLocations(prefix?: string): void {
  if (prefix === undefined) return aclLocations.clear();
  for (const url of [...aclLocations.keys()]) if (url.startsWith(prefix)) aclLocations.delete(url);
}

/**
 * Finds the resource's ACL and reads it, with its ETag: the base of a write.
 * Always asks the server where the ACL is and reads it without a kept copy
 * (conditional.ts, invariant 1).
 */
export async function getAccess(resourceUrl: string, ownerWebId: string): Promise<ResourceAccess> {
  const aclUrl = await aclLocation(resourceUrl, true);
  try {
    const { text, etag } = await readWithEtag(aclUrl);
    return { ...parseAcl(text, aclUrl, resourceUrl, ownerWebId), aclUrl, turtle: text, etag, inherited: false };
  } catch (err) {
    if ((err as ConditionalError).status === 404) {
      return { ...emptyRules(), aclUrl, turtle: null, etag: null, inherited: true };
    }
    throw err;
  }
}

/**
 * The same, for showing: the ACL's location from memory and the document
 * revalidated through read.ts (ADR 007). Never the base of a write.
 */
export async function readAccess(resourceUrl: string, ownerWebId: string): Promise<ResourceAccess> {
  const aclUrl = await aclLocation(resourceUrl);
  const res = await readTurtle(aclUrl);
  if (res.status === 404) return { ...emptyRules(), aclUrl, turtle: null, etag: null, inherited: true };
  if (!res.ok) {
    const err = new Error(`Could not read ${aclUrl} (${res.status}).`) as ConditionalError;
    err.status = res.status;
    throw err;
  }
  const rules = parseAcl(await res.text(), aclUrl, resourceUrl, ownerWebId);
  return { ...rules, aclUrl, turtle: null, etag: res.headers.get("etag"), inherited: false };
}

/**
 * Sets one agent's modes on a resource; an empty list removes the agent.
 *
 * When the resource has no own `.acl`, the new one REPLACES inheritance: after
 * this, only the owner and what is written here apply to it. That is why the
 * caller passes the whole intended state, and why the owner block is always in it.
 * All of `modes` reach inside a folder, unless only some are `asked` for.
 */
export async function setAgentAccess(
  resourceUrl: string,
  ownerWebId: string,
  agentWebId: string,
  modes: Mode[],
  asked: Mode[] = modes
): Promise<void> {
  if (!isValidWebId(agentWebId)) throw new Error(`Not a valid WebID: ${agentWebId}`);
  await updateAccess(resourceUrl, ownerWebId, (rules) => ({
    ...rules,
    agents: [
      ...rules.agents.filter((a) => a.webId !== agentWebId),
      ...(modes.length ? [{ webId: agentWebId, modes: sortModes(modes) }] : []),
    ],
  }), { agents: [{ webId: agentWebId, modes: asked }] });
}

/** Sets the modes for everyone signed in (`acl:AuthenticatedAgent`). */
export async function setAuthenticatedAccess(
  resourceUrl: string,
  ownerWebId: string,
  modes: Mode[]
): Promise<void> {
  await updateAccess(resourceUrl, ownerWebId, (rules) => ({ ...rules, authenticated: sortModes(modes) }));
}

/** "Can read" and "Can edit" (slice C2). Control is never granted from the screen. */
export const PRESETS = {
  read: ["read"] as Mode[],
  edit: ["read", "append", "write"] as Mode[],
};

/** The preset a set of modes matches, or null: shown as "Custom", changed only in the technical rules. */
export function presetOf(modes: Mode[]): keyof typeof PRESETS | null {
  const key = sortModes(modes).join(",");
  if (key === PRESETS.read.join(",")) return "read";
  if (key === PRESETS.edit.join(",")) return "edit";
  return null;
}

/** Someone changed the rules after the screen read them: nothing is written. */
export function changedMeanwhile(url: string): ConditionalError {
  const err = new Error(
    `The access rules of ${url} changed after this screen read them. Nothing was saved; they are shown again as they are now.`
  ) as ConditionalError;
  err.code = "conflict";
  err.status = 412;
  return err;
}

/** Rules of its own, read without a version tag: a change by someone else would go unseen, so nothing is written. */
export function noVersionTag(url: string): ConditionalError {
  const err = new Error(
    `The access rules of ${url} were not saved: there is no version tag (ETag) from the server for them, ` +
      "so there is no way to tell whether someone else changed them in the meantime, and saving could erase their changes."
  ) as ConditionalError;
  err.code = "no-etag";
  return err;
}

/**
 * Writes the whole intended state of a resource's rules (the permissions
 * panel's Save), only if they are still what the screen showed: `basedOn` is
 * the ETag it read, `null` when the resource had no rules of its own. An
 * item without its own `.acl` gets one, which replaces inheritance. A grant
 * on a folder that did not reach what is inside still does not (`insideAfter`).
 * Returns the `.acl` as written.
 */
export async function setAccess(
  resourceUrl: string,
  ownerWebId: string,
  next: Pick<AccessRules, "agents" | "public" | "authenticated">,
  basedOn: string | null,
  asked?: Asked
): Promise<string> {
  for (const a of next.agents) if (!isValidWebId(a.webId)) throw new Error(`Not a valid WebID: ${a.webId}`);
  const current = await getAccess(resourceUrl, ownerWebId);
  if ((current.inherited ? null : current.etag) !== basedOn) throw changedMeanwhile(resourceUrl);
  if (current.unknown.length > 0) {
    throw new Error(
      "These access rules include something this app does not understand yet. " +
        "Editing them here would silently delete it, so nothing was changed."
    );
  }
  const body = serializeAcl(resourceUrl, current.aclUrl, ownerWebId, {
    agents: next.agents.map((a) => ({ webId: a.webId, modes: sortModes(a.modes) })),
    public: sortModes(next.public),
    authenticated: sortModes(next.authenticated),
    inherits: insideAfter(current, next, asked),
  });
  await putRules(resourceUrl, body, current);
  return body;
}

/** Whether two `.acl` texts say the same: a server may lay one out its own way. */
export function sameAcl(a: string, b: string, aclUrl: string): boolean {
  const said = (turtle: string) =>
    new Parser({ baseIRI: aclUrl }).parse(turtle).map((q) => JSON.stringify([q.subject.value, q.predicate.value, q.object.termType, q.object.value])).sort().join("\n");
  try {
    return a === b || said(a) === said(b);
  } catch {
    return false;
  }
}

/** Whether a hand edit changed or removed a rule this app does not understand: it cannot tell who that shuts out. */
export function unknownChanged(before: string, after: string, aclUrl: string, resourceUrl: string): boolean {
  const said = (turtle: string) => {
    const { unknown } = parseAcl(turtle, aclUrl, resourceUrl, "");
    if (!unknown.length) return "";
    // A blank node has another name at each reading: those rules are compared whole.
    return new Parser({ baseIRI: aclUrl }).parse(turtle).filter((q) => q.subject.termType === "BlankNode" || unknown.includes(q.subject.value))
      .map((q) => JSON.stringify([q.predicate.value, q.object.termType, q.object.termType === "BlankNode" ? "" : q.object.value])).sort().join("\n");
  };
  const was = said(before);
  return was !== "" && was !== said(after);
}

/** Writes an `.acl` as given, only if the item's rules are still `current`. */
export async function putRules(resourceUrl: string, turtle: string, current: ResourceAccess): Promise<void> {
  try {
    if (current.inherited) await createOnly(current.aclUrl, turtle);
    else await writeIfMatch(current.aclUrl, turtle, current.etag);
  } catch (err) {
    if ((err as ConditionalError).status === 412) throw changedMeanwhile(resourceUrl);
    throw err;
  }
}

/** Sets the modes for anyone, signed in or not (`foaf:Agent`): "Anyone with the link". */
export async function setPublicAccess(resourceUrl: string, ownerWebId: string, modes: Mode[]): Promise<void> {
  await updateAccess(resourceUrl, ownerWebId, (rules) => ({ ...rules, public: sortModes(modes) }));
}

/**
 * Restore from parent: removes the resource's own `.acl`, so the rules of the
 * folder above apply again. Refused on a pod root (it has no parent, and
 * without its `.acl` nobody could reach the pod), and when the rules changed
 * since the screen read them.
 */
export async function removeOwnRules(resourceUrl: string, basedOn: string | null): Promise<void> {
  const head = await authFetch(resourceUrl, { method: "HEAD" });
  if (!head.ok) {
    const err = new Error(`Could not reach ${resourceUrl} (${head.status}).`) as ConditionalError;
    err.status = head.status;
    throw err;
  }
  if (advertisesStorageType(head.headers.get("link"))) {
    throw new Error("A pod's root has no folder above it: its rules cannot be removed.");
  }
  const aclUrl = aclUrlFromLink(head.headers.get("link"), resourceUrl);
  if (!aclUrl) throw new Error(`${resourceUrl} advertises no access-control document.`);
  if (!basedOn) throw noVersionTag(resourceUrl);
  const res = await authFetch(aclUrl, { method: "DELETE", headers: { "If-Match": basedOn } });
  if (res.status === 412 || res.status === 404) throw changedMeanwhile(resourceUrl);
  if (!res.ok) {
    const err = new Error(`Could not remove ${aclUrl} (${res.status}).`) as ConditionalError;
    err.status = res.status;
    throw err;
  }
}

/* ── The technical rules, edited by hand (C6) ──────────────────────────── */

/** What the raw editor checks before Save is allowed. */
export interface RawCheck {
  /** Why the text is not Turtle; null when it parses. */
  parseError: string | null;
  /** The owner is named with Control over the resource (and `acl:default` on a folder). */
  ownerKeepsControl: boolean;
  /** The same for Read, in that rule or another of yours: without it, this app cannot open the rules again. */
  ownerKeepsRead: boolean;
  /** The rules as the simple panel reads them; null when the text does not parse. */
  rules: AccessRules | null;
}

/** What to fix when `ownerKeepsControl` is false: on screen beside the text, and in the refusal. */
export function howToKeepControl(resourceUrl: string): string {
  const targets = resourceUrl.endsWith("/") ? "acl:accessTo and acl:default" : "acl:accessTo";
  return (
    `One rule (a acl:Authorization) must name your WebID with acl:agent, give it acl:Read and acl:Control, and name this item with ${targets}. ` +
    "Write each address between < and >: in quotes, it counts for nothing."
  );
}

export function checkRawAcl(turtle: string, resourceUrl: string, aclUrl: string, ownerWebId: string): RawCheck {
  let quads: Quad[];
  try {
    // Turtle only: by default the parser also takes quoted triples and graphs.
    quads = new Parser({ baseIRI: aclUrl, format: "text/turtle" }).parse(turtle);
  } catch (err) {
    return { parseError: (err as Error).message, ownerKeepsControl: false, ownerKeepsRead: false, rules: null };
  }
  const isContainer = resourceUrl.endsWith("/");
  // A text that spells an address is not that address: the server matches neither your WebID nor the item.
  const named = quads.filter((q) => q.object.termType === "NamedNode");
  const has = (s: string, p: string, o: string) => named.some((q) => q.subject.value === s && q.predicate.value === ACL + p && q.object.value === o);
  const subjects = new Set(
    named.filter((q) => q.predicate.value === RDF_TYPE && q.object.value === ACL + "Authorization").map((q) => q.subject.value)
  );
  const mine = [...subjects].filter(
    (s) => has(s, "agent", ownerWebId) && has(s, "accessTo", resourceUrl) && (!isContainer || has(s, "default", resourceUrl))
  );
  const keeps = (mode: string) => mine.some((s) => has(s, "mode", ACL + mode));
  return { parseError: null, ownerKeepsControl: keeps("Control"), ownerKeepsRead: keeps("Read"), rules: parseAcl(turtle, aclUrl, resourceUrl, ownerWebId) };
}

/**
 * Saves a hand-edited `.acl`. Refused unless it parses, the owner keeps
 * Read and Control, and nobody changed the rules since they were read (`basedOn`: the
 * ETag read). Only rules of the item's own are edited by hand, so null means
 * the server gave no ETag.
 */
export async function saveRawAcl(resourceUrl: string, ownerWebId: string, turtle: string, basedOn: string | null): Promise<void> {
  const aclUrl = await aclLocation(resourceUrl, true);
  const check = checkRawAcl(turtle, resourceUrl, aclUrl, ownerWebId);
  if (check.parseError) throw new Error(`These rules are not valid Turtle: ${check.parseError} Nothing was saved.`);
  if (!check.ownerKeepsControl) {
    throw new Error("These rules would take Control away from you: you could lock yourself out. " + howToKeepControl(resourceUrl) + " Nothing was saved.");
  }
  if (!check.ownerKeepsRead) {
    throw new Error("These rules would take Read away from you: this app could not open them again. " + howToKeepControl(resourceUrl) + " Nothing was saved.");
  }
  if (!basedOn) throw noVersionTag(resourceUrl);
  const res = await authFetch(aclUrl, {
    method: "PUT",
    headers: { "Content-Type": "text/turtle", "If-Match": basedOn },
    body: turtle,
  });
  if (res.status === 412) throw changedMeanwhile(resourceUrl);
  if (!res.ok) {
    const err = new Error(`Could not write ${aclUrl} (${res.status}).`) as ConditionalError;
    err.status = res.status;
    throw err;
  }
}

/** Read → refuse-if-unknown → transform → conditional write, one retry on 412. */
async function updateAccess(
  resourceUrl: string,
  ownerWebId: string,
  change: (rules: AccessRules) => AccessRules,
  asked?: Asked
): Promise<void> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const current = await getAccess(resourceUrl, ownerWebId);
    if (current.unknown.length > 0) {
      // Rule 3.
      throw new Error(
        "These access rules include something this app does not understand yet " +
          "(for example group or app-origin sharing). Editing them here would " +
          "silently delete it, so nothing was changed."
      );
    }
    const next = change(current);
    const body = serializeAcl(resourceUrl, current.aclUrl, ownerWebId, { ...next, inherits: insideAfter(current, next, asked) });
    try {
      if (current.inherited) {
        await createOnly(current.aclUrl, body);
      } else {
        await writeIfMatch(current.aclUrl, body, current.etag);
      }
      return;
    } catch (err) {
      if ((err as ConditionalError).status !== 412 || attempt === 1) throw err;
    }
  }
}

/** PUT that fails with 412 if someone created the document in the meantime. */
async function createOnly(url: string, body: string): Promise<void> {
  const res = await authFetch(url, {
    method: "PUT",
    headers: { "Content-Type": "text/turtle", "If-None-Match": "*" },
    body,
  });
  if (!res.ok) {
    const err = new Error(`Could not write ${url} (${res.status}).`) as ConditionalError;
    err.status = res.status;
    err.code = "write-failed";
    throw err;
  }
}
