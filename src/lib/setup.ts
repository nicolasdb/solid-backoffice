/**
 * Setting up a collective on the signed-in account's own pod, in the layout
 * of solid-kit ADR 006 §10: `collective.ttl` at the root, everything else
 * under `collective/`, the inbox at `inbox/`.
 *
 * Three rules shape it:
 *
 * - ORDER. Every container gets its own rules before anything is written in
 *   it, so nothing ever follows the pod root's rules; `collective.ttl` is
 *   written last, and made public at once: discovery (`findRunCollective`)
 *   flips the moment it exists. The order is `setupPlan`'s, pinned in
 *   `setup.test.ts`. The account's profile names `inbox/` after all that: the
 *   collective works without it (`collective.ttl` names the same inbox), so
 *   a profile that cannot be written never holds the collective back.
 * - IDEMPOTENT. Run again after a failure, it finishes what is missing: a
 *   file is created only where there is none (`If-None-Match: *`), and rules
 *   that exist are added to, never replaced (an existing `inbox/` keeps
 *   every grant it has; the puller's Read is added).
 * - ONE WEBID PER GRANT. The agent and the confronters are named one by one;
 *   never a group (ADR 006 §2). Every rule goes through `acl.ts`.
 */
import { Parser } from "n3";
import { getAccess, isValidWebId, PRESETS, readAccess, setAccess, type AgentGrant, type Mode } from "./acl";
import { authFetch } from "./auth";
import { createOnly, followedBy, listFolder, type FileError } from "./files";
import { agentName } from "./agents";
import { ensureContainer, exists } from "./pod";
import { findRunCollective, type Collective } from "./collective";
import { advertiseInbox } from "./newcomer";
import { NS } from "./vocab";

/** What the person chose on the set-up form. */
export interface SetupChoices {
  /** The IRI's fragment: `collective.ttl#<slug>`. Permanent. */
  slug: string;
  /** `foaf:name`. */
  name: string;
  slogan?: string;
  description?: string;
  /** Members share a folder with `agent` (`sc:feature sc:Sharing`). */
  sharing: boolean;
  /** The puller (`sc:agent`): one WebID, required with sharing. */
  agent?: string;
  /** `sc:confronter`: zero or more WebIDs, with sharing only. */
  confronters?: string[];
  /** `integrator/` (HyperActive, the Hypers ideas board) with `ideas/`, `voices/`, `comments/`, `links/`, `answers/`: the owner's rules on integrator/ only, inherited below; members are added per WebID at invite or accept time. */
  integrator?: boolean;
}

/** The rules a step writes, besides the owner (always Read, Write, Control). */
export interface Rules {
  agents: AgentGrant[];
  public: Mode[];
  authenticated: Mode[];
}

export type PlanStep =
  | { kind: "container"; url: string; label: string }
  | { kind: "file"; url: string; label: string; body: string; contentType: string }
  /** The owner's profile names the inbox at `url`, unless it names one. */
  | { kind: "profile"; url: string; label: string }
  | {
      kind: "rules";
      url: string;
      label: string;
      rules: Rules;
      /**
       * With no rules of its own, start from what it follows now (only
       * `inbox/`, which may predate the collective and must keep working).
       */
      keepFollowed?: boolean;
    };

/** Why a name cannot be used, or null. Lowercase letters, digits and single hyphens. */
export function slugProblem(slug: string): string | null {
  if (!slug) return "Give the collective a short name.";
  if (slug.length > 40) return "Keep the short name under 40 characters.";
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) {
    return "Use lowercase letters, digits and hyphens only, with no hyphen at the start or end.";
  }
  return null;
}

/** Checks the choices before anything is written; throws on the first problem. */
export function checkChoices(choices: SetupChoices): void {
  const problem = slugProblem(choices.slug);
  if (problem) throw new Error(problem);
  if (!choices.name.trim()) throw new Error("Give the collective a title.");
  if (choices.sharing) {
    if (!choices.agent || !isValidWebId(choices.agent)) {
      throw new Error("Sharing needs the agent's WebID: an https:// address with no spaces.");
    }
    for (const c of choices.confronters ?? []) {
      if (!isValidWebId(c)) throw new Error(`Not a valid WebID: ${c}`);
    }
  }
}

/** A Turtle string literal: JSON's escapes are Turtle's. */
function literal(value: string): string {
  return JSON.stringify(value);
}

function uniq(values: string[]): string[] {
  return [...new Set(values.map((v) => v.trim()).filter(Boolean))];
}

/** The collective's IRI on this pod. */
export function collectiveIri(podUrl: string, slug: string): string {
  return new URL("collective.ttl#" + slug, podUrl).href;
}

/**
 * `collective.ttl`, with IRIs relative to itself. Without sharing it names
 * no agent and no procedures (the pipeline's folders are not created).
 */
export function buildCollectiveTtl(choices: SetupChoices, _podUrl?: string): string {
  // WebIDs are spliced into Turtle below: checked for every caller.
  checkChoices(choices);
  const confronters = choices.sharing ? uniq(choices.confronters ?? []) : [];
  const lines = [
    `<#${choices.slug}>`,
    "    a sc:Collective, foaf:Group;",
    `    foaf:name ${literal(choices.name.trim())};`,
    ...(choices.slogan?.trim() ? [`    schema:slogan ${literal(choices.slogan.trim())};`] : []),
    ...(choices.description?.trim() ? [`    schema:description ${literal(choices.description.trim())};`] : []),
    "    sc:roster <collective/members.ttl>;",
    "    ldp:inbox <inbox/>;",
    ...(choices.sharing
      ? [
          "    sc:procedures <collective/principles/>;",
          "    sc:feature sc:Sharing;",
          `    sc:agent <${choices.agent}>;`,
          ...confronters.map((c) => `    sc:confronter <${c}>;`),
        ]
      : []),
    "    sc:guide <collective/guide/>.",
  ];
  return [
    "# The collective's description (solid-kit ADR 006 §10). Public: anyone may read it.",
    `@prefix sc: <${NS.sc}>.`,
    `@prefix foaf: <${NS.foaf}>.`,
    `@prefix ldp: <${NS.ldp}>.`,
    `@prefix schema: <${NS.schema}>.`,
    "",
    ...lines,
    "",
  ].join("\n");
}

/** `collective/members.ttl` at creation: no member yet. */
export const MEMBERS_TTL = `# members.ttl: the collective's side of the handshake (solid-kit ADR 006 §2).
#
# Descriptive only: it grants NOTHING. Rights stay in the .acl files, one
# WebID at a time.
#
# Two kinds of lines, both facts the collective owns:
# - foaf:member, under the collective's IRI from collective.ttl;
# - foaf:nick, the short name the collective uses in its folders' paths. Set
#   at acceptance, never changed once used.
# Names and agents are NOT copied here: they are read from each profile.
#
# Empty at creation: the backoffice adds both lines when a request is
# accepted, for example:
# <../collective.ttl#name> foaf:member <https://pod.example/alice/profile/card#me> .
# <https://pod.example/alice/profile/card#me> foaf:nick "alice" .

@prefix foaf: <http://xmlns.com/foaf/0.1/> .
`;

/** `collective/guide/README.md`: what the guide is for. */
export const GUIDE_README = `# Guide

This folder is public: anyone, member or not, may read it, and so may the
agents that welcome newcomers.

Put here what a newcomer needs before and after joining: how to join, what
the collective expects, the words it uses (a glossary), questions often
asked. Plain Markdown files, one subject each.
`;

/** `collective/README.md`: a short manifest of what the collective holds. Only the folders that exist. */
export function collectiveReadme(choices: SetupChoices): string {
  const lines = [
    `# ${choices.name.trim()}`,
    "",
    `This is the home of ${choices.name.trim()}. It holds what the collective keeps, one folder each. Members can read this file.`,
    "",
    "- `members.ttl`: who is in the collective. Members and the collective's agent read it.",
    ...(choices.sharing
      ? [
          "- `snapshots/`: copies of what members chose to share. The agent writes them; members and confronters read them.",
          "- `confrontations/`: where the confronters compare shared work. The agent and confronters read and write here.",
          "- `actions/`: what the collective decided to do. The agent and confronters read and write here.",
          "- `briefs/`: short summaries for members. The agent and confronters read and write here.",
          "- `principles/`: how the collective works, and its procedures. The agent and confronters read them.",
        ]
      : []),
    "- `guide/`: what a newcomer needs to know. Anyone can read it.",
    "",
    "The collective's agent keeps this file up to date.",
    "",
  ];
  return lines.join("\n");
}

/**
 * Every write of the set-up, in order. Containers first, then their rules,
 * then what goes inside; `collective.ttl` last, then its public rule.
 *
 * Without sharing: `inbox/`, `collective/` (owner only), `members.ttl`
 * (follows `collective/`) and `guide/` (public). With sharing, also
 * `snapshots/`, `confrontations/`, `actions/`, `briefs/`, `principles/`,
 * each with the table's rules (ADR 006 §10).
 */
export function setupPlan(podUrl: string, choices: SetupChoices): PlanStep[] {
  checkChoices(choices);
  const at = (path: string) => new URL(path, podUrl).href;
  const agent = choices.sharing ? choices.agent! : null;
  const confronters = choices.sharing ? uniq(choices.confronters ?? []) : [];

  /** One grant per WebID; a WebID named twice gets both sets of modes. */
  const grants = (...sets: [string[], Mode[]][]): AgentGrant[] => {
    const merged = new Map<string, Set<Mode>>();
    for (const [ids, modes] of sets) {
      for (const id of ids) {
        const set = merged.get(id) ?? new Set<Mode>();
        modes.forEach((m) => set.add(m));
        merged.set(id, set);
      }
    }
    return [...merged].map(([webId, set]) => ({ webId, modes: [...set] }));
  };
  const read: Mode[] = ["read"];
  const edit = PRESETS.edit;
  const puller = agent ? [agent] : [];
  const none: Rules = { agents: [], public: [], authenticated: [] };
  const rules = (path: string, label: string, r: Partial<Rules>, keepFollowed = false): PlanStep => ({
    kind: "rules",
    url: at(path),
    label,
    rules: { ...none, ...r },
    ...(keepFollowed ? { keepFollowed } : {}),
  });
  const folder = (path: string, label: string, r: Partial<Rules>): PlanStep[] => [
    { kind: "container", url: at(path), label: `Create ${label}` },
    rules(path, `Set the rules of ${label}`, r),
  ];

  const steps: PlanStep[] = [
    { kind: "container", url: at("inbox/"), label: "Create the inbox" },
    rules("inbox/", "Open the inbox to anyone signed in", { authenticated: ["append"], agents: grants([puller, read]) }, true),
    ...folder("collective/", "collective/", { agents: grants([puller, read], [confronters, read]) }),
    {
      kind: "file",
      url: at("collective/README.md"),
      label: "Write the collective's README",
      body: collectiveReadme(choices),
      contentType: "text/markdown",
    },
    {
      kind: "file",
      url: at("collective/members.ttl"),
      label: "Create the members list",
      body: MEMBERS_TTL,
      contentType: "text/turtle",
    },
  ];
  if (agent) {
    steps.push(
      ...folder("collective/snapshots/", "snapshots/", { agents: grants([puller, edit], [confronters, read]) }),
      ...folder("collective/confrontations/", "confrontations/", { agents: grants([puller, read], [confronters, edit]) }),
      ...folder("collective/actions/", "actions/", { agents: grants([puller, read], [confronters, edit]) }),
      ...folder("collective/briefs/", "briefs/", { agents: grants([puller, read], [confronters, edit]) }),
      ...folder("collective/principles/", "principles/", { agents: grants([puller, read], [confronters, read]) })
    );
  }
  if (choices.integrator) {
    steps.push(
      ...folder("integrator/", "integrator/", {}),
      // No rules of their own: a member's rule sits once on integrator/ (acl:default) and reaches all five; a rule here would hide it.
      ...["ideas/", "voices/", "comments/", "links/", "answers/"].map((name): PlanStep => ({ kind: "container", url: at("integrator/" + name), label: `Create integrator/${name}` }))
    );
  }
  steps.push(
    ...folder("collective/guide/", "guide/", { public: read }),
    { kind: "file", url: at("collective/guide/README.md"), label: "Write the guide's README", body: GUIDE_README, contentType: "text/markdown" },
    {
      kind: "file",
      url: at("collective.ttl"),
      label: "Describe the collective",
      body: buildCollectiveTtl(choices, podUrl),
      contentType: "text/turtle",
    },
    rules("collective.ttl", "Make the description public", { public: read })
  );
  return steps;
}

export interface SetupProgress {
  step: PlanStep;
  index: number;
  total: number;
  /** False when it was already there and nothing was written. */
  changed: boolean;
}

/**
 * Sets up the collective on the signed-in owner's pod. Refuses a pod that
 * already runs a collective, except the same one left half-done (its
 * `collective.ttl` written, its rules not): then it finishes.
 */
export async function setUpCollective(
  podUrl: string,
  owner: string,
  choices: SetupChoices,
  onProgress?: (p: SetupProgress) => void
): Promise<void> {
  // Not in `setupPlan`: moving a collective and turning sharing on reuse it, and neither is about the owner's profile.
  const plan: PlanStep[] = [
    ...setupPlan(podUrl, choices),
    { kind: "profile", url: new URL("inbox/", podUrl).href, label: "Name the inbox in your profile" },
  ];
  const existing = await findRunCollective(podUrl);
  if (existing) {
    const same = existing.configUrl === new URL("collective.ttl", podUrl).href && existing.group === collectiveIri(podUrl, choices.slug);
    if (!same) throw new Error(`This pod already runs a collective: ${existing.name}. One pod runs one collective.`);
  }
  await runPlan(plan, podUrl, owner, onProgress);
}

/** Walks a plan, step by step; what is already there is kept. */
export async function runPlan(
  plan: PlanStep[],
  podUrl: string,
  owner: string,
  onProgress?: (p: SetupProgress) => void
): Promise<void> {
  for (const [index, step] of plan.entries()) {
    let changed = true;
    if (step.kind === "container") {
      if (await exists(step.url)) changed = false;
      else await ensureContainer(step.url);
    } else if (step.kind === "file") {
      try {
        await createOnly(step.url, step.body, step.contentType);
      } catch (err) {
        if ((err as FileError).code !== "exists") throw err;
        changed = false;
      }
    } else if (step.kind === "profile") {
      changed = await advertiseInbox(owner, step.url);
    } else {
      changed = await addRules(step.url, podUrl, owner, step.rules, step.keepFollowed ?? false);
    }
    onProgress?.({ step, index, total: plan.length, changed });
  }
}

function union(a: Mode[], b: Mode[]): Mode[] {
  return [...new Set([...a, ...b])];
}

function sameModes(a: Mode[], b: Mode[]): boolean {
  return a.length === b.length && a.every((m) => b.includes(m));
}

/**
 * Gives a resource rules of its own holding at least `wanted`. With none,
 * writes them whole (after what it follows now, when `keepFollowed`); with
 * some, adds what is missing in one conditional write, never removing a
 * grant. Returns whether anything was written.
 */
async function addRules(url: string, podUrl: string, owner: string, wanted: Rules, keepFollowed: boolean): Promise<boolean> {
  const current = await getAccess(url, owner);
  let base: Rules = current.inherited ? { agents: [], public: [], authenticated: [] } : current;
  if (current.inherited && keepFollowed) {
    const followed = await followedBy(url, owner, podUrl);
    if (followed) base = followed.access;
  }
  const agents = new Map(base.agents.map((a) => [a.webId, a.modes]));
  for (const a of wanted.agents) {
    if (a.webId === owner) continue;
    agents.set(a.webId, union(agents.get(a.webId) ?? [], a.modes));
  }
  const next: Rules = {
    agents: [...agents].map(([webId, modes]) => ({ webId, modes })),
    public: union(base.public, wanted.public),
    authenticated: union(base.authenticated, wanted.authenticated),
  };
  if (!current.inherited) {
    const unchanged =
      sameModes(next.public, current.public) &&
      sameModes(next.authenticated, current.authenticated) &&
      next.agents.every((a) => sameModes(a.modes, current.agents.find((c) => c.webId === a.webId)?.modes ?? []));
    if (unchanged) return false;
  }
  await setAccess(url, owner, next, current.inherited ? null : current.etag);
  return true;
}

/* ── A set-up left half-done ───────────────────────────────────────────── */

/**
 * The choices a collective's description holds, to run the set-up again over
 * it: the short name from its IRI's fragment, and the confronters from its
 * Turtle (the parsed collective does not keep them; none without it).
 */
export function choicesFrom(collective: Collective, turtle?: string): SetupChoices {
  const slug = new URL(collective.group).hash.slice(1);
  const choices: SetupChoices = { slug, name: collective.name, sharing: collective.sharing };
  if (collective.slogan) choices.slogan = collective.slogan;
  if (collective.description) choices.description = collective.description;
  if (collective.sharing) {
    choices.agent = collective.agent;
    const quads = turtle ? new Parser({ baseIRI: collective.configUrl }).parse(turtle) : [];
    choices.confronters = quads
      .filter((q) => q.subject.value === collective.group && (q.predicate.value === NS.sc + "confronter" || q.predicate.value === NS.hsLegacy + "confronter"))
      .map((q) => q.object.value);
  }
  return choices;
}

/**
 * Whether a collective's set-up got to its last step: `collective.ttl` has
 * rules of its own that let anyone read it. Only for the collective/ layout;
 * a `config.ttl` was set up by hand.
 */
export async function isSetUp(collective: Collective, owner: string): Promise<boolean> {
  if (collective.layout !== "collective") return true;
  const access = await readAccess(collective.configUrl, owner);
  return !access.inherited && access.public.includes("read");
}

/** Runs the set-up again with what `collective.ttl` says, to finish it. */
export async function finishSetUp(
  collective: Collective,
  owner: string,
  onProgress?: (p: SetupProgress) => void
): Promise<void> {
  const res = await authFetch(collective.configUrl, { headers: { Accept: "text/turtle" } });
  if (!res.ok) throw new Error(`Could not read ${collective.configUrl} (${res.status}).`);
  const podUrl = new URL("./", collective.configUrl).href;
  await setUpCollective(podUrl, owner, choicesFrom(collective, await res.text()), onProgress);
}

/** The line said once the set-up is done. */
export function setUpLine(name: string, progress: SetupProgress[]): string {
  const folders = progress.filter((p) => p.step.kind === "container").length;
  return `${name} is set up: ${folders} folders, their rules, collective.ttl public.`;
}


/* ── The agents this pod holds, to suggest on the form ──────────────────── */

/** An agent found in this pod's `profile/`: its WebID and `foaf:name`. */
export interface PodAgent {
  webId: string;
  name: string;
}

/**
 * The agents this pod holds, read from `profile/` (slice D writes them at
 * `profile/<name>#me`): every document there but `card` whose `#me`
 * names an issuer, so a retired agent (no issuer) is left out. Works on any
 * server: it only lists a folder of your own pod. An unreadable `profile/`
 * or document gives fewer suggestions, never an error.
 */
export async function podAgents(podUrl: string, fetchImpl: typeof fetch = authFetch): Promise<PodAgent[]> {
  let items: { url: string; isFolder: boolean }[];
  try {
    items = await listFolder(new URL("profile/", podUrl).href);
  } catch {
    return [];
  }
  const docs = items.filter((i) => !i.isFolder && !/\/(card|about\.ttl)$/.test(i.url) && !i.url.endsWith(".acl"));
  const found = await Promise.all(
    docs.map(async ({ url }): Promise<PodAgent | null> => {
      try {
        const res = await fetchImpl(url, { headers: { Accept: "text/turtle" } });
        if (!res.ok) return null;
        const turtle = await res.text();
        if (!/oidcIssuer\b/.test(turtle) || !turtle.includes("<#me>")) return null;
        const webId = url + "#me";
        return { webId, name: agentName(turtle, webId) };
      } catch {
        return null;
      }
    })
  );
  return found.filter((a): a is PodAgent => a !== null);
}
