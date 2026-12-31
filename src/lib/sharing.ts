/**
 * Sharing a folder you picked with a collective's agent (slice G,
 * docs/explanation/sharing.md). The folder is yours, not the app's, so its
 * rules are merged, never set whole: the same as adding a person in the
 * access panel.
 *
 * - Share: the collective's agent Can read, your agents (`acl:delegates` in
 *   your profile) Can edit; everything else the folder allowed stays. A
 *   folder without rules of its own gets a copy of the ones it followed,
 *   plus these. A folder the app creates for it starts from you and your
 *   agents only, and so does any folder above it the app creates on the way:
 *   nothing new is public.
 * - Stop sharing asks what the folder's rules become (`stopPlan`): kept as
 *   they are without that agent (the default; a folder shared with two
 *   collectives stays shared with the other one), the folder above's again
 *   (its own `.acl` deleted), or you and your agents only. None of them, nor
 *   Undo, opens anything to someone who could not open it before.
 * - Shared: whether the agent is named with Read, in its own rules or
 *   inherited ones. Public is not shared.
 *
 * One conditional write each, based on rules read fresh: nothing written
 * over a change made meanwhile.
 */
import { changedMeanwhile, getAccess, noVersionTag, PRESETS, putRules, reaches, removeOwnRules, sameAcl, setAccess, type AccessRules, type AgentGrant, type Mode } from "./acl";
import { effectiveAccess, followedBy, listFolder, parentOf } from "./files";
import { ensureContainer, exists } from "./pod";
import { PROTECTED } from "./move";

type Rules = Pick<AccessRules, "agents" | "public" | "authenticated">;
const NOTHING: Rules = { agents: [], public: [], authenticated: [] };

/** Never offered for sharing: apps, this one included, depend on them. The pod root neither. */
export const NOT_SHAREABLE = ["profile/", "settings/", "inbox/"];

/**
 * Whether `folderUrl` may be shared with a collective: a folder in your pod,
 * not one of the above, not one this app or the connector depends on
 * (`move.ts`'s protected paths), not `agents/` (a proposed folder, not made yet: a
 * temporary hand-over between an agent and you when the agent has no write
 * grant elsewhere. Your agents' profiles are in `profile/`), and nothing under `collective/`: a collective's own
 * working folders are never shared with another collective.
 */
export function shareable(folderUrl: string, podUrl: string): boolean {
  if (!folderUrl.endsWith("/") || !folderUrl.startsWith(podUrl) || folderUrl === podUrl) return false;
  const path = folderUrl.slice(podUrl.length);
  if (PROTECTED.includes(path) || path.startsWith("collective/") || path.startsWith("agents/")) return false;
  return !NOT_SHAREABLE.some((p) => path.startsWith(p));
}

/** The grants sharing adds: your agents edit, the collective's agent reads. */
export function sharingRules(agent: string, delegates: string[]): AgentGrant[] {
  return [
    ...delegates.filter((d) => d !== agent).map((webId) => ({ webId, modes: PRESETS.edit })),
    { webId: agent, modes: PRESETS.read },
  ];
}

/** `rules` with `grants` added: modes are joined, never taken away. */
export function withGrants(rules: Rules, grants: AgentGrant[]): Rules {
  const agents = rules.agents.map((a) => ({ webId: a.webId, modes: [...a.modes] }));
  for (const g of grants) {
    const known = agents.find((a) => a.webId === g.webId);
    if (known) known.modes = [...new Set<Mode>([...known.modes, ...g.modes])];
    else agents.push({ webId: g.webId, modes: [...g.modes] });
  }
  return { agents, public: [...rules.public], authenticated: [...rules.authenticated] };
}

/** `rules` without `webId`: everything else as it was. */
export function withoutAgent(rules: Rules, webId: string): Rules {
  return { agents: rules.agents.filter((a) => a.webId !== webId), public: [...rules.public], authenticated: [...rules.authenticated] };
}

const notUnderstood = () =>
  new Error(
    "The rules this would start from include something this app does not understand yet. " +
      "Copying them here would silently drop it, so nothing was changed."
  );

/**
 * Adds `grants` to the rules of `url`, keeping everything else. Without
 * rules of its own, it starts from those it followed, or from nothing but
 * you when `fromScratch`. One conditional write, retried once on a change
 * made meanwhile.
 */
export async function addGrants(url: string, owner: string, podUrl: string, grants: AgentGrant[], fromScratch = false): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    const own = await getAccess(url, owner);
    let base: Rules = own;
    if (own.inherited && !fromScratch) {
      const followed = await followedBy(url, owner, podUrl);
      if (followed?.access.unknown.length) throw notUnderstood();
      base = followed?.access ?? NOTHING;
    } else if (own.inherited) {
      base = NOTHING;
    }
    if (grants.every((g) => reaches(base, url, g.webId, g.modes))) return; // already allowed: no rules written
    try {
      await setAccess(url, owner, withGrants(base, grants), own.inherited ? null : own.etag, { agents: grants });
      return;
    } catch (err) {
      if ((err as { status?: number }).status !== 412 || attempt > 0) throw err;
    }
  }
}

/**
 * Creates `folderUrl` and any missing folder above it. Each folder created
 * above it gets rules of its own (you, your agents edit), so it does not
 * pass on the pod root's (public Read, on a new pod). Returns whether
 * `folderUrl` itself was created.
 */
async function missingFolders(folderUrl: string, podUrl: string): Promise<string[]> {
  const missing: string[] = [];
  for (let url: string | null = folderUrl; url && url !== podUrl && url.startsWith(podUrl); url = parentOf(url)) {
    if (await exists(url)) break;
    missing.unshift(url);
  }
  return missing;
}

async function createMissing(missing: string[], folderUrl: string, owner: string, delegates: string[], tick: () => void): Promise<void> {
  for (const url of missing) {
    await ensureContainer(url);
    tick();
    if (url === folderUrl) continue;
    const agents = delegates.map((webId) => ({ webId, modes: PRESETS.edit }));
    await setAccess(url, owner, { agents, public: [], authenticated: [] }, null);
    tick();
  }
}

/**
 * Shares `folderUrl` with `agent` (see the top of this file); creates it first if needed.
 * `onStep(done, total)` is called after each write (a folder made, its rules, the grant).
 */
export async function shareFolder(
  folderUrl: string,
  owner: string,
  podUrl: string,
  agent: string,
  delegates: string[],
  onStep?: (done: number, total: number) => void
): Promise<void> {
  if (!shareable(folderUrl, podUrl)) throw new Error("This folder cannot be shared with a collective: pick a folder of your own.");
  const missing = await missingFolders(folderUrl, podUrl);
  const total = missing.length * 2 - (missing.includes(folderUrl) ? 1 : 0) + 1;
  let done = 0;
  const tick = () => onStep?.(++done, total);
  onStep?.(0, total);
  await createMissing(missing, folderUrl, owner, delegates, tick);
  await addGrants(folderUrl, owner, podUrl, sharingRules(agent, delegates), missing.includes(folderUrl));
  tick();
}

/** Takes `agent` out of the folder's own rules. Nothing else changes; without rules of its own, nothing to do. */
export async function stopSharing(folderUrl: string, owner: string, agent: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    const own = await getAccess(folderUrl, owner);
    if (own.inherited || !own.agents.some((a) => a.webId === agent)) return;
    try {
      await setAccess(folderUrl, owner, withoutAgent(own, agent), own.etag);
      return;
    } catch (err) {
      if ((err as { status?: number }).status !== 412 || attempt > 0) throw err;
    }
  }
}

export type StopChoice = "keep" | "follow" | "only";

/** What the folder's rules can become when sharing stops; the screen asks which. */
export interface StopPlan {
  folderUrl: string;
  /** Whether the folder has rules of its own. */
  own: boolean;
  /** Their version tag as read; null when it has none, or the server gave no tag. */
  basedOn: string | null;
  /** Without rules of its own: the folder the agent reads it through. Stopping cannot change that here. */
  through: string | null;
  /** The rules now, the collective's agent included. */
  now: Rules;
  /** Its own rules as written, for Undo; null without any. */
  turtle: string | null;
  /** Some of them are not understood by this app. */
  unknown: boolean;
  /** What of them reaches inside the folder. */
  inside: Rules;
  /** Why following the folder above is not offered: it would let in someone new, or leave you out. */
  notFollowed: { from: string; why: "opens" | "you" } | null;
  podUrl: string;
  /** The stop, or its Undo, was done, but the folder above could not be read again after it. */
  unchecked?: boolean;
  /** Each choice offered, with the rules it leaves. "keep" is always there. */
  options: { choice: StopChoice; rules: Rules; from?: string }[];
}

/**
 * Reads the folder's rules fresh and says what stopping may leave:
 * - keep: the same, without `agent`;
 * - follow: what the folder above passes on, when the folder has rules of
 *   its own (they are deleted), unless that lets in anyone new (`opensMore`) or leaves you out;
 * - only: you and your agents, when anyone else would still be named.
 */
export async function stopPlan(folderUrl: string, owner: string, podUrl: string, agent: string, delegates: string[]): Promise<StopPlan> {
  const own = await getAccess(folderUrl, owner);
  const followed = await followedBy(folderUrl, owner, podUrl);
  if (own.inherited) {
    const now = followed?.access ?? NOTHING;
    return { folderUrl, own: false, basedOn: null, through: followed?.from ?? null, now, turtle: null, unknown: false, inside: now, notFollowed: null, podUrl, options: [{ choice: "keep", rules: now }] };
  }
  const keep = withoutAgent(own, agent);
  const options: StopPlan["options"] = [{ choice: "keep", rules: keep }];
  // What it follows reaches the folder and what is inside alike: compared with the least of the two.
  const why = !followed ? null : !followed.access.ownerInside ? "you" : opensMore(own.inherits, followed.access) ? "opens" : null;
  if (followed && !followed.access.unknown.length && !why) {
    const { agents, public: pub, authenticated } = followed.access;
    options.push({ choice: "follow", rules: { agents, public: pub, authenticated }, from: followed.from });
  }
  const yours = keep.agents.filter((a) => delegates.includes(a.webId));
  const others = keep.agents.length > yours.length || keep.public.length > 0 || keep.authenticated.length > 0;
  if (others) options.push({ choice: "only", rules: { agents: yours, public: [], authenticated: [] } });
  return { folderUrl, own: true, basedOn: own.etag, through: null, now: { agents: own.agents, public: own.public, authenticated: own.authenticated }, turtle: own.turtle, unknown: own.unknown.length > 0, inside: own.inherits, notFollowed: followed && why ? { from: followed.from, why } : null, podUrl, options };
}

/** Whether `next` lets anyone do what `before` does not, a person counted among anyone and anyone signed in. */
function opensMore(before: Rules, next: Rules): boolean {
  const more = (modes: Mode[], had: Mode[]) => modes.some((m) => !had.includes(m) && !(m === "append" && had.includes("write")));
  const signedIn = [...before.public, ...before.authenticated];
  return (
    more(next.public, before.public) ||
    more(next.authenticated, signedIn) ||
    next.agents.some((a) => more(a.modes, [...signedIn, ...(before.agents.find((b) => b.webId === a.webId)?.modes ?? [])]))
  );
}

/** The same people with the same modes, compared one by one: "anyone" must not hide a change to a person. */
function sameRules(a: Rules, b: Rules): boolean {
  const said = (r: Rules) => JSON.stringify([[...r.public].sort(), [...r.authenticated].sort(), r.agents.map((g) => [g.webId, ...[...g.modes].sort()].join(" ")).sort()]);
  return said(a) === said(b);
}

/** The folder still follows what the plan said it would: the same folder above, with the same rules. */
async function stillFollows(plan: StopPlan, owner: string): Promise<boolean> {
  const option = plan.options.find((o) => o.choice === "follow");
  const now = await followedBy(plan.folderUrl, owner, plan.podUrl);
  return Boolean(option && now?.from === option.from && now?.access.ownerInside && !now.access.unknown.length && sameRules(option.rules, now.access));
}

/** After a write: the folder's rules now, to take it back, if the folder above changed. A failed read takes nothing back. */
async function changedAbove(plan: StopPlan, owner: string) {
  plan.unchecked = false;
  try {
    return (await stillFollows(plan, owner)) ? null : await getAccess(plan.folderUrl, owner);
  } catch {
    plan.unchecked = true;
    return null;
  }
}

/**
 * Stops sharing the way the person chose, in one conditional write based on
 * the rules the plan read: changed meanwhile, or read without a version tag,
 * nothing is written. Returns the rules it left, for Undo: the `.acl` as
 * written, or null when the folder follows the one above.
 */
export async function stopSharingAs(plan: StopPlan, owner: string, choice: StopChoice): Promise<string | null> {
  if (!plan.own) return null; // nothing of its own to change
  if (!plan.basedOn) throw noVersionTag(plan.folderUrl);
  const option = plan.options.find((o) => o.choice === choice);
  if (!option) throw new Error("That choice is not offered for this folder.");
  if (choice === "follow") {
    if (!(await stillFollows(plan, owner))) throw changedMeanwhile(option.from ?? plan.folderUrl);
    await removeOwnRules(plan.folderUrl, plan.basedOn);
    // No version tag covers two documents: changed above in between, the folder's own rules go back.
    const now = await changedAbove(plan, owner);
    if (!now) return null;
    if (now.inherited && plan.turtle !== null) await putRules(plan.folderUrl, plan.turtle, now);
    throw changedMeanwhile(option.from ?? plan.folderUrl);
  }
  return setAccess(plan.folderUrl, owner, option.rules, plan.basedOn);
}

/**
 * Puts the folder's own rules back as they were written (the toast's Undo),
 * only while they are still what stopping `left`: anyone removed since, here or
 * in the folder above it follows, would get their access back.
 */
export async function restoreRules(plan: StopPlan, owner: string, left: string | null): Promise<void> {
  if (!plan.own || plan.turtle === null) return;
  const now = await getAccess(plan.folderUrl, owner);
  const untouched = left === null ? now.inherited && (await stillFollows(plan, owner)) : now.turtle !== null && sameAcl(now.turtle, left, now.aclUrl);
  if (!untouched) throw changedSinceStop(plan.folderUrl);
  try {
    await putRules(plan.folderUrl, plan.turtle, now);
  } catch (err) {
    throw (err as { status?: number }).status === 412 ? changedSinceStop(plan.folderUrl) : err;
  }
  const written = left === null ? await changedAbove(plan, owner) : null;
  if (!written) return;
  if (written.turtle === plan.turtle) await removeOwnRules(plan.folderUrl, written.etag);
  throw changedSinceStop(plan.folderUrl);
}

function changedSinceStop(url: string): Error {
  const message = `The access rules of ${url} changed after you stopped sharing. Undo could give access back to someone removed since, so nothing was changed.`;
  return Object.assign(new Error(message), { code: "conflict", status: 412 });
}

/**
 * Whether the folder is shared with `agent`: the agent is named with Read in
 * the rules that apply, its own or inherited. A public folder is readable by
 * anyone, the agent too, but that is not sharing: it says nothing about
 * this collective, and stopping must still be possible. Nor is Read on the
 * folder without what is inside. A missing folder: no.
 */
export async function sharedWith(folderUrl: string, owner: string, podUrl: string, agent: string): Promise<boolean> {
  try {
    const rules = await effectiveAccess(folderUrl, owner, podUrl);
    if (!rules) return false;
    return reaches(rules.access, folderUrl, agent, ["read"]);
  } catch (err) {
    if ((err as { status?: number }).status === 404) return false;
    throw err;
  }
}

/**
 * The folders offered in the picker: the first two levels of your pod, those
 * that may be shared (`shareable`). A folder that cannot be listed is left out.
 */
export async function shareableFolders(podUrl: string): Promise<string[]> {
  const folders = async (url: string) =>
    (await listFolder(url)).filter((i) => i.isFolder && shareable(i.url, podUrl)).map((i) => i.url);
  const top = await folders(podUrl);
  const below = await Promise.all(top.map((url) => folders(url).catch(() => [] as string[])));
  return [...top, ...below.flat()].sort();
}
