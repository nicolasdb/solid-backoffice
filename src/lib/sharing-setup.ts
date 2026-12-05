/**
 * "Turn on sharing" (decided 5 Dec 2026): a collective set up for membership
 * only, in the collective/ layout, starts collecting what members share. The
 * collective's agent is one of the agents the owner already has (You, New
 * agent), designated here; it is not a kind of agent of its own.
 *
 * Writes, in this order:
 *
 * 1. The agent's working folders, exactly as the set-up with sharing makes
 *    them (`setupPlan`, ADR 006 §10's table): its Read added to the rules
 *    of `inbox/` and `collective/` (so it reads the members list), then
 *    `snapshots/`, `confrontations/`, `actions/`, `briefs/`,
 *    `principles/`, each with its rules before anything goes in it. Rules
 *    are added to, never replaced.
 * 2. `collective/README.md`, only while it is still the set-up's own text.
 * 3. `collective.ttl` LAST, in one conditional write (`If-Match` on the
 *    ETag read at the start): `sc:feature sc:Sharing`, `sc:agent` and
 *    `sc:procedures` appended, everything else in the file kept as it is.
 *    Members see "Sharing" offered the moment it is written, and the step
 *    disappears from the owner's screen; written last, a failure before it
 *    leaves the step on screen, and running it again finishes the rest.
 *
 * Existing members are not changed: the members list then offers to let each
 * one read the new folders ("Let them read it").
 */
import { Writer, DataFactory, Parser, type Quad } from "n3";
import { isValidWebId } from "./acl";
import { readWithEtag, writeIfMatch, type ConditionalError } from "./conditional";
import { parseCollectiveConfig, type Collective } from "./collective";
import { createOnly, type FileError } from "./files";
import { choicesFrom, collectiveReadme, runPlan, setupPlan, type PlanStep, type SetupProgress } from "./setup";
import { NS } from "./vocab";

/** The folders the agent works in, under `collective/`. */
export const AGENT_FOLDERS = ["snapshots/", "confrontations/", "actions/", "briefs/", "principles/"];

const { namedNode, quad } = DataFactory;
const key = (q: Quad) => `${q.subject.value} ${q.predicate.value} ${q.object.value}`;

/**
 * The text of `collective.ttl` with sharing declared: the triples it lacks,
 * appended as N-Triples (absolute IRIs, so no prefix is needed and nothing
 * already in the file moves). Null when nothing is missing.
 */
export function withSharing(turtle: string, configUrl: string, group: string, agent: string): string | null {
  const have = new Set(new Parser({ baseIRI: configUrl }).parse(turtle).map(key));
  const subject = namedNode(group);
  const wanted = [
    quad(subject, namedNode(NS.sc + "feature"), namedNode(NS.sc + "Sharing")),
    quad(subject, namedNode(NS.sc + "agent"), namedNode(agent)),
    quad(subject, namedNode(NS.sc + "procedures"), namedNode(new URL("collective/principles/", configUrl).href)),
  ];
  const missing = wanted.filter((q) => !have.has(key(q)));
  if (!missing.length) return null;
  const lines = new Writer({ format: "N-Triples" }).quadsToString(missing);
  return turtle + (turtle.endsWith("\n") ? "" : "\n") + "\n# Sharing turned on by the backoffice.\n" + lines;
}

/** The writes of step 1, from the set-up's plan: only what sharing adds. */
export function sharingPlan(collective: Collective, turtle: string, agent: string): PlanStep[] {
  const pod = new URL("./", collective.configUrl).href;
  const home = pod + "collective/";
  const choices = { ...choicesFrom(collective, turtle), sharing: true, agent };
  const labels: Record<string, string> = {
    [pod + "inbox/"]: "Let the agent read the inbox",
    [home]: "Let the agent read collective/ and its members list",
  };
  return setupPlan(pod, choices).flatMap((step): PlanStep[] => {
    if (step.kind === "rules" && labels[step.url]) return [{ ...step, label: labels[step.url] }];
    return AGENT_FOLDERS.some((f) => step.url === home + f) ? [step] : [];
  });
}

/**
 * Turns sharing on with `agent` as the collective's agent. Refuses, writing
 * nothing, when the collective is not in the collective/ layout, already
 * shares with another agent, or names another agent in collective.ttl. Run
 * again after a failure, it finishes what is missing.
 */
export async function turnOnSharing(
  collective: Collective,
  owner: string,
  agent: string,
  onProgress?: (p: SetupProgress) => void
): Promise<void> {
  agent = agent.trim();
  if (collective.layout !== "collective") {
    throw new Error(`${collective.name} is described by config.ttl: move it to the new layout first.`);
  }
  if (!isValidWebId(agent)) throw new Error("The agent's WebID starts with https:// and has no spaces.");
  const url = collective.configUrl;
  const { text, etag } = await readWithEtag(url);
  if (!etag) throw new Error(`${url} came without a version tag, so it cannot be changed safely. Nothing was written.`);
  // Read again here, not taken from the screen: what the file says now decides.
  const now = parseCollectiveConfig(text, url, collective.group);
  if (now.agent && now.agent !== agent) {
    throw new Error(
      `collective.ttl already names ${now.agent} as the collective's agent. Pick that one, or change collective.ttl first. Nothing was written.`
    );
  }
  const next = withSharing(text, url, collective.group, agent);
  if (next) {
    // Checked before any write: the result must read as sharing with this agent.
    const after = parseCollectiveConfig(next, url, collective.group);
    if (!after.sharing || after.agent !== agent) throw new Error(`${url} would not read as sharing with ${agent}. Nothing was written.`);
  }

  const plan = sharingPlan(now, text, agent);
  const pod = new URL("./", url).href;
  const total = plan.length + 2;
  await runPlan(plan, pod, owner, (p) => onProgress?.({ ...p, total }));

  const readme = await updateReadme(now, text);
  onProgress?.({ step: readme.step, index: plan.length, total, changed: readme.changed });

  const step: PlanStep = { kind: "file", url, label: "Turn sharing on in collective.ttl", body: next ?? text, contentType: "text/turtle" };
  if (next) {
    try {
      await writeIfMatch(url, next, etag);
    } catch (err) {
      if ((err as ConditionalError).status === 412) {
        throw new Error("collective.ttl changed since it was read, so sharing was not turned on in it. Open the page again and retry.");
      }
      throw err;
    }
  }
  onProgress?.({ step, index: plan.length + 1, total, changed: next !== null });
}

/**
 * `collective/README.md` lists the agent's folders only when it is still the
 * text the set-up wrote for a membership-only collective; one the collective
 * edited is left as it is. A missing one is written.
 */
async function updateReadme(collective: Collective, turtle: string): Promise<{ step: PlanStep; changed: boolean }> {
  const url = new URL("collective/README.md", collective.configUrl).href;
  const choices = choicesFrom(collective, turtle);
  const body = collectiveReadme({ ...choices, sharing: true });
  const step: PlanStep = { kind: "file", url, label: "List the new folders in the collective's README", body, contentType: "text/markdown" };
  let current: { text: string; etag: string | null };
  try {
    current = await readWithEtag(url);
  } catch (err) {
    if ((err as ConditionalError).status !== 404) throw err;
    try {
      await createOnly(url, body, "text/markdown");
      return { step, changed: true };
    } catch (e) {
      if ((e as FileError).code === "exists") return { step, changed: false };
      throw e;
    }
  }
  const own = collectiveReadme({ ...choices, sharing: false });
  if (current.text !== own || !current.etag) return { step, changed: false };
  try {
    await writeIfMatch(url, body, current.etag, "text/markdown");
  } catch (err) {
    // Edited meanwhile: theirs now, so it stays as it is.
    if ((err as ConditionalError).status === 412) return { step, changed: false };
    throw err;
  }
  return { step, changed: true };
}

/** The line said once sharing is on. */
export function sharingOnLine(name: string): string {
  return `Sharing is on for ${name}: members can now share a folder with its agent.`;
}
