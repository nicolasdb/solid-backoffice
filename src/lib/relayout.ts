/**
 * Moving a collective from the layout before (`config.ttl`, `membres.ttl`,
 * folders at the pod root) to its own folder (solid-kit ADR 006 §10,
 * migration step 7): `collective.ttl` at the root, everything else under
 * `collective/`.
 *
 * The order is the design (pinned in `relayout.test.ts`):
 *
 * 1. Step 1's set-up plan (`setupPlan`), up to `collective.ttl`: every
 *    container with its rules before anything is written in it, and
 *    `collective/members.ttl` written with the old roster, every
 *    `foaf:member` under the new IRI.
 * 2. Each member and their delegates get Read from the table
 *    (`memberReadTargets` of the new collective), before the collective
 *    can be found there: grant before announcing. Never a copy of an old
 *    `.acl`.
 * 3. `collective.ttl`, then public: discovery flips.
 * 4. At once, `config.ttl` becomes the forwarding note (conditional write).
 * 5. The old roster and its rules are deleted; the old pipeline folders
 *    are deleted when empty, `principles/` and `guide/` moved under
 *    `collective/` with their rules (`move.ts`).
 *
 * Run again after a failure before 4 (a "half-moved" pod: both files
 * describe the collective), it finishes: what exists is kept, rules are
 * added to, the roster gets only the lines it lacks.
 */
import { DataFactory, Parser, Writer, type Quad, type Term } from "n3";
import { aclLocation, getAccess, reaches, setAgentAccess, type Mode } from "./acl";
import { authFetch } from "./auth";
import { readWithEtag, writeIfMatch, type ConditionalError } from "./conditional";
import { forwardingTarget, loadCollective, parseCollectiveConfig, type Collective } from "./collective";
import { memberReadTargets, parseRosterEntries, readersOf, readPerson } from "./admin";
import { listFolder, nameOf } from "./files";
import { deleteTree, move, type MoveError } from "./move";
import { readTurtle } from "./read";
import { choicesFrom, collectiveIri, GUIDE_README, MEMBERS_TTL, runPlan, setupPlan, slugProblem } from "./setup";
import { NS } from "./vocab";

export type MoveCheck = { ok: true } | { ok: false; reason: string };

/** The layout before's folders that are deleted once empty (never moved). */
export const OLD_PIPELINE = ["depots/", "confrontations/", "chantiers/", "briefs/"];
/** Folders of the layout before whose files move under `collective/`. */
export const OLD_MOVED: [from: string, to: string][] = [
  ["principles/", "collective/principles/"],
  ["guide/", "collective/guide/"],
];
/** What makes a pod not movable yet: a snapshot or a confrontation (HyperScope). */
const HOLDS_WORK = ["depots/", "confrontations/"];

const podOf = (c: Pick<Collective, "configUrl">): string => new URL("./", c.configUrl).href;
const slugOf = (c: Pick<Collective, "group">): string => new URL(c.group).hash.slice(1);

/** A folder's items, or null when it is not there. */
async function itemsIn(url: string): Promise<string[] | null> {
  try {
    return (await listFolder(url)).map((i) => i.url);
  } catch (err) {
    if ((err as { status?: number }).status === 404) return null;
    throw err;
  }
}

/**
 * Whether this collective can move now: only the layout before, a name the
 * new IRI can keep, its inbox at `inbox/`, and nothing in `depots/` or
 * `confrontations/` (moving snapshots is not written yet).
 */
export async function canMove(collective: Collective): Promise<MoveCheck> {
  if (collective.layout !== "root") return { ok: false, reason: "It is already in its own folder." };
  const pod = podOf(collective);
  const slug = slugOf(collective);
  const problem = slugProblem(slug);
  if (problem) return { ok: false, reason: `Its name in its address, "${slug}", cannot be kept as it is: ${problem}` };
  if (collective.inbox !== pod + "inbox/") return { ok: false, reason: `Its inbox is at ${collective.inbox}, not at inbox/ beside config.ttl.` };
  for (const folder of HOLDS_WORK) {
    let items: string[] | null;
    try {
      items = await itemsIn(pod + folder);
    } catch (err) {
      return { ok: false, reason: `${folder} could not be checked (${err instanceof Error ? err.message : String(err)}).` };
    }
    if (items?.length) {
      return { ok: false, reason: `It holds snapshots or confrontations (${folder} is not empty): moving them is not supported yet.` };
    }
  }
  return { ok: true };
}

/** `schema:url`, the invitation address an agent hands out, in either schema.org scheme. */
function urlsOf(collective: Collective, configTurtle: string): { predicate: string; url: string }[] {
  const predicates = [NS.schema + "url", "https://schema.org/url"];
  return new Parser({ baseIRI: collective.configUrl })
    .parse(configTurtle)
    .filter((q) => q.subject.value === collective.group && predicates.includes(q.predicate.value) && q.object.termType === "NamedNode")
    .map((q) => ({ predicate: q.predicate.value, url: q.object.value }));
}

/** What the set-up does not write but the collective said: carried as statements of their own. */
function extraLines(collective: Collective, slug: string, configTurtle: string): string {
  const lines: string[] = [];
  for (const { predicate, url } of urlsOf(collective, configTurtle)) lines.push(`<#${slug}> <${predicate}> <${url}>.`);
  if (collective.suggestedFolder) lines.push(`<#${slug}> sc:suggestedFolder ${JSON.stringify(collective.suggestedFolder)}.`);
  if (!collective.sharing && collective.agent) lines.push(`<#${slug}> sc:agent <${collective.agent}>.`);
  return lines.length ? lines.join("\n") + "\n" : "";
}

/** The old roster's statements, the old IRI replaced by the new one wherever it is. */
export function rewriteRoster(turtle: string, rosterUrl: string, from: string, to: string): Quad[] {
  const swap = (t: Term): Term => (t.termType === "NamedNode" && t.value === from ? DataFactory.namedNode(to) : t);
  return new Parser({ baseIRI: rosterUrl })
    .parse(turtle)
    .map((q) => DataFactory.quad(swap(q.subject) as Quad["subject"], q.predicate, swap(q.object) as Quad["object"]));
}

function ntriples(quads: Quad[]): string {
  return new Writer({ format: "N-Triples" }).quadsToString(quads);
}

const key = (q: Quad) => `${q.subject.value} ${q.predicate.value} ${q.object.termType}:${q.object.value}`;

/** `collective/members.ttl` written on an earlier run: adds the lines it lacks, in one conditional write. */
async function completeRoster(url: string, quads: Quad[]): Promise<void> {
  const { text, etag } = await readWithEtag(url);
  const have = new Set(new Parser({ baseIRI: url }).parse(text).map(key));
  const missing = quads.filter((q) => !have.has(key(q)));
  if (!missing.length) return;
  await writeIfMatch(url, text + (text.endsWith("\n") ? "" : "\n") + ntriples(missing), etag);
}

/** Adds Read for one WebID, inside too, keeping any modes it has where it has them (a confronter keeps Write). */
export async function addRead(target: string, owner: string, webId: string): Promise<void> {
  const current = await getAccess(target, owner);
  const modes = current.agents.find((a) => a.webId === webId)?.modes ?? [];
  if (reaches(current, target, webId, ["read"])) return;
  await setAgentAccess(target, owner, webId, [...new Set<Mode>([...modes, "read"])], ["read"]);
}

async function del(url: string): Promise<void> {
  const res = await authFetch(url, { method: "DELETE" });
  if (!res.ok && res.status !== 404) throw new Error(`Could not delete ${url} (${res.status}).`);
}

/** The forwarding note an old config.ttl keeps (ADR 006 §10). */
export function forwardingNote(slug: string): string {
  return [
    "# This collective moved: its description is collective.ttl (solid-kit ADR 006 §10).",
    "@prefix owl: <http://www.w3.org/2002/07/owl#>.",
    "",
    `<#${slug}> owl:sameAs <collective.ttl#${slug}>.`,
    "",
  ].join("\n");
}

export interface MoveResult {
  /** The collective as loaded through the note: `movedFrom` is the old IRI, ready for `tellMembers`. */
  collective: Collective;
  /** What stayed at the old place, with why: a folder not empty, a file already at the new place. */
  kept: string[];
}

/**
 * Moves the collective. `collective` is the one found by its config.ttl
 * (also on a half-moved pod: `loadCollective(config.ttl)`). Refused, with
 * nothing written, when `canMove` says no or a collective.ttl there
 * describes another collective.
 */
export async function moveCollective(collective: Collective, owner: string, onProgress?: (line: string) => void): Promise<MoveResult> {
  const check = await canMove(collective);
  if (!check.ok) throw new Error(check.reason);
  const pod = podOf(collective);
  const slug = slugOf(collective);
  const from = collective.group;
  const to = collectiveIri(pod, slug);
  const entry = pod + "collective.ttl";
  const roster = pod + "collective/members.ttl";

  const existing = await readTurtle(entry);
  if (existing.ok) {
    try {
      parseCollectiveConfig(await existing.text(), entry, to);
    } catch {
      throw new Error(`${entry} is already there and does not describe ${to}. Nothing was changed.`);
    }
  } else if (existing.status !== 404) {
    throw new Error(`Could not check ${entry} (${existing.status}).`);
  }

  const config = await readWithEtag(collective.configUrl);
  const choices = choicesFrom(collective, config.text);
  const oldRoster = await readWithEtag(collective.roster);
  const members = parseRosterEntries(oldRoster.text, collective.roster, from).members.map((m) => m.webId);
  const quads = rewriteRoster(oldRoster.text, collective.roster, from, to);

  const plan = setupPlan(pod, choices).map((step) => {
    if (step.kind !== "file") return step;
    if (step.url === roster) return { ...step, body: MEMBERS_TTL + "\n" + ntriples(quads) };
    if (step.url === entry) return { ...step, body: step.body + extraLines(collective, slug, config.text) };
    return step;
  });
  const at = plan.findIndex((s) => s.kind === "file" && s.url === entry);
  const description = plan[at];
  if (description.kind !== "file") throw new Error("The set-up plan has no collective.ttl.");

  // 1. Containers, rules, the roster.
  await runPlan(plan.slice(0, at), pod, owner, ({ step, changed }) => {
    if (step.kind === "file" && step.url === roster && !changed) return;
    onProgress?.(step.label);
  });
  await completeRoster(roster, quads);

  // 2. Each member and their agents, from the table.
  const moved = parseCollectiveConfig(description.body, entry);
  const targets = await memberReadTargets(moved, owner);
  for (const webId of members) {
    if (webId === owner) continue;
    const person = await readPerson(webId);
    for (const reader of readersOf(person)) for (const target of targets) await addRead(target, owner, reader);
    onProgress?.(`Let ${person.profile?.name ?? webId} read the collective`);
  }

  // 3. The description, then public.
  await runPlan(plan.slice(at), pod, owner, ({ step }) => onProgress?.(step.label));

  // 4. At once, the forwarding note.
  const now = await readWithEtag(collective.configUrl);
  if (forwardingTarget(now.text, collective.configUrl, from) !== to) {
    try {
      await writeIfMatch(collective.configUrl, forwardingNote(slug), now.etag);
    } catch (err) {
      if ((err as ConditionalError).status === 412) throw new Error(`${collective.configUrl} changed meanwhile: run the move again.`);
      throw err;
    }
  }
  onProgress?.("Leave in config.ttl the line that says where it moved");

  // 5. What the layout before leaves.
  const kept = await cleanUp(pod, owner, collective.roster, onProgress);

  return { collective: await loadCollective(from), kept };
}

/**
 * Removes the forwarding note, the last of the old address. Read again here
 * (never the display cache): refused unless config.ttl still parses as a
 * forwarding note to this collective and nothing else. The delete is
 * conditional on the ETag just read; its own .acl goes too if the server
 * kept one (CSS deletes it with the resource, so a 404 there is fine).
 * After it, `findRunCollective` finds the collective with no `movedFrom`.
 */
export async function dropForwardingNote(collective: Collective): Promise<void> {
  if (collective.layout !== "collective" || !collective.movedFrom) throw new Error(`${collective.name} has not moved: there is no old address to remove.`);
  const url = new URL(collective.movedFrom).href.split("#")[0];
  const now = await readWithEtag(url);
  if (forwardingTarget(now.text, url, collective.movedFrom) !== collective.group) {
    throw new Error(`${url} is no longer only a note saying where ${collective.name} moved. Nothing was deleted.`);
  }
  if (!now.etag) throw new Error(`${url} came without an ETag, so it cannot be deleted safely. Nothing was deleted.`);
  // Its rules' address is asked before it goes: after, nothing answers.
  const acl = await aclLocation(url, true).catch(() => null);
  const res = await authFetch(url, { method: "DELETE", headers: { "If-Match": now.etag } });
  if (res.status === 412) throw new Error(`${url} changed meanwhile: nothing was deleted. Look again.`);
  if (!res.ok && res.status !== 404) throw new Error(`Could not delete ${url} (${res.status}).`);
  if (acl) await del(acl);
}

/** The roster files the layout before used, at the pod root. */
const OLD_ROSTERS = ["membres.ttl", "members.ttl"];

async function present(url: string): Promise<boolean> {
  const res = await authFetch(url, { method: "HEAD" });
  if (res.status === 404) return false;
  if (!res.ok) throw new Error(`Could not check ${url} (${res.status}).`);
  return true;
}

/**
 * What the layout before left at the pod root of a moved collective, for
 * "Finish the move": an old roster, an empty pipeline folder, `principles/`
 * or `guide/`. A pipeline folder that is not empty is not counted: the
 * move leaves it on purpose.
 */
export async function leftovers(collective: Collective): Promise<string[]> {
  if (collective.layout !== "collective" || !collective.movedFrom) return [];
  const pod = podOf(collective);
  const found: string[] = [];
  for (const name of OLD_ROSTERS) if (await present(pod + name)) found.push(pod + name);
  for (const folder of OLD_PIPELINE) {
    const items = await itemsIn(pod + folder);
    if (items !== null && !items.length) found.push(pod + folder);
  }
  for (const [old] of OLD_MOVED) if ((await itemsIn(pod + old)) !== null) found.push(pod + old);
  return found;
}

/**
 * The end of a move that stopped after the forwarding note: the same clean-up
 * as `moveCollective`'s last step, run again until nothing is left. The
 * old roster is found by its usual names, since config.ttl no longer says.
 */
export async function finishMoveTail(collective: Collective, owner: string, onProgress?: (line: string) => void): Promise<MoveResult> {
  if (collective.layout !== "collective" || !collective.movedFrom) throw new Error(`${collective.name} has not moved: there is nothing to finish.`);
  const pod = podOf(collective);
  const rosters = [];
  for (const name of OLD_ROSTERS) if (await present(pod + name)) rosters.push(pod + name);
  const kept = await cleanUp(pod, owner, rosters, onProgress);
  return { collective: await loadCollective(collective.movedFrom), kept };
}

/** Deletes the old rosters and empty pipeline folders; moves `principles/` and `guide/` under `collective/`. */
async function cleanUp(pod: string, owner: string, oldRosters: string | string[], onProgress?: (line: string) => void): Promise<string[]> {
  const roster = pod + "collective/members.ttl";
  const kept: string[] = [];
  for (const old of [oldRosters].flat()) {
    if (old === roster || !old.startsWith(pod)) continue;
    // Its rules' address is asked before it goes: after, nothing answers.
    const acl = await aclLocation(old, true).catch(() => null);
    await del(old);
    if (acl) await del(acl);
    onProgress?.(`Delete the old roster, ${nameOf(old)}`);
  }
  for (const folder of OLD_PIPELINE) {
    const items = await itemsIn(pod + folder);
    if (items === null) continue;
    if (items.length) {
      kept.push(`${folder}: not empty`);
      continue;
    }
    await deleteTree(pod + folder, pod);
    onProgress?.(`Delete the empty ${folder}`);
  }
  for (const [old, next] of OLD_MOVED) {
    const items = await itemsIn(pod + old);
    if (items === null) continue;
    if ((await itemsIn(pod + next)) === null) {
      // Not set up (membership only): the whole folder, its own rules with it.
      await move(pod + old, pod + next, owner, pod);
      onProgress?.(`Move ${old} to ${next}`);
      continue;
    }
    for (const item of items) {
      const dest = pod + next + item.slice((pod + old).length);
      if (await isSetupReadme(dest)) await del(dest);
      try {
        await move(item, dest, owner, pod);
      } catch (err) {
        if ((err as MoveError).code !== "exists" && (err as MoveError).code !== "refused") throw err;
        kept.push(`${old}${nameOf(item)}: ${(err as Error).message}`);
      }
    }
    if (!(await itemsIn(pod + old))?.length) await deleteTree(pod + old, pod);
    onProgress?.(`Move what ${old} held to ${next}`);
  }

  return kept;
}

/** The guide's README as the set-up wrote it, untouched: the old guide's own file replaces it. */
async function isSetupReadme(url: string): Promise<boolean> {
  if (!url.endsWith("/guide/README.md")) return false;
  const res = await authFetch(url, { cache: "no-store" });
  return res.ok && (await res.text()) === GUIDE_README;
}
