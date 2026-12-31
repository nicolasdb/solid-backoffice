/**
 * After a folder's rules took access away from someone: what inside still lets
 * them in (docs/explanation/access-rules.md, "Still open inside"). Nearest
 * rules win, so an item with rules of its own does not follow the change.
 *
 * It only reads, and it is never surer than what it read: whatever could not
 * be listed, read or understood makes the look not `complete`. It stops at
 * `LIMIT` items or `LIMIT_MS`, nearest levels first, `AT_ONCE` requests at a time.
 */
import { AUTHENTICATED, FOAF_AGENT, readAccess, type AccessRules, type Mode, type ResourceAccess } from "./acl";
import { effectiveAccess, listFolder, nameOf } from "./files";

export const LIMIT = 500;
export const LIMIT_MS = 30_000;
const AT_ONCE = 4;

type Rules = Pick<AccessRules, "agents" | "public" | "authenticated">;

/** A folder's rules as they were before the save. */
export type Before = Rules & Pick<AccessRules, "inherits"> & {
  /** The save changed a rule this app does not understand: anyone may have lost access. */
  unclear?: boolean;
};

export interface Change {
  url: string;
  before: Before;
  /** What was saved, for when it cannot be read again. */
  saved: Before;
  /** Deleted since: only what was moved out of it is left to look at. */
  gone?: boolean;
}

/** An item moved or renamed since: its own rules went with it. */
export interface Moved {
  from: string;
  to: string;
}

export interface Place {
  url: string;
  /** From the folder that was changed: "drafts/plan.md". */
  path: string;
}

export interface OpenPlace extends Place {
  /** "public" (anyone), "authenticated" (anyone signed in), or a WebID. */
  who: { who: string; modes: Mode[] }[];
}

export interface Found {
  open: OpenPlace[];
  /** Their rules are not understood: they may let someone in. */
  check: Place[];
  /** Everything inside was listed, read and understood. */
  complete: boolean;
}

/** Real people only: "acl:agent foaf:Agent" lets nobody in. */
const people = (rules: Rules) => rules.agents.filter((a) => /^https?:/i.test(a.webId) && a.webId !== FOAF_AGENT && a.webId !== AUTHENTICATED);

/** Writing includes adding. */
const full = (modes: Mode[]) => new Set<Mode>(modes.includes("write") ? [...modes, "append"] : modes);

/** All that `who` can do: a person is also anyone signed in, who is also anyone. */
function reach(rules: Rules, who: string): Set<Mode> {
  const named = people(rules).find((a) => a.webId === who)?.modes ?? [];
  return full([...rules.public, ...(who === "public" ? [] : rules.authenticated), ...named]);
}

interface Loss {
  url: string;
  before: Before;
  after: Before;
}

/** What `who` could do on the folder, or inside it, and no longer can. */
function lost({ before, after }: Loss, who: string): Set<Mode> {
  const gone = new Set<Mode>();
  for (const [was, now] of [[before, after], [before.inherits, after.inherits]]) {
    const still = reach(now, who);
    for (const m of before.unclear ? (["read", "append", "write"] as const) : reach(was, who)) if (!still.has(m)) gone.add(m);
  }
  return gone;
}

const someoneLost = (loss: Loss) => ["public", "authenticated", ...people(loss.before).map((a) => a.webId)].some((who) => lost(loss, who).size > 0);

/** Who an item's own rules let in, among those who lost access. */
function stillIn(access: ResourceAccess, isFolder: boolean, losses: Loss[], owner: string): OpenPlace["who"] {
  // Read on a folder alone shows its list, and opens nothing inside.
  const grants = (here: Mode[], inside: Mode[] = []) => (isFolder ? [...new Set([...inside, ...here.filter((m) => m !== "read")])] : here);
  const named = losses.flatMap((l) => people(l.before).map((a) => a.webId));
  const found: OpenPlace["who"] = [];
  // Whoever lost anything, with all they can do here; adding alone only if adding was lost.
  const add = (who: string, modes: Mode[], through: string[]) => {
    const gone = new Set(losses.flatMap((l) => through.flatMap((w) => [...lost(l, w)])));
    if (!gone.size || (modes.every((m) => m === "append") && !gone.has("append"))) return;
    const covered = full(found.filter((f) => f.who === "public" || f.who === "authenticated").flatMap((f) => f.modes));
    if ([...full(modes)].some((m) => !covered.has(m))) found.push({ who, modes });
  };
  add("public", grants(access.public, access.inherits.public), ["public", "authenticated", ...named]);
  add("authenticated", grants(access.authenticated, access.inherits.authenticated), ["authenticated", ...named]);
  for (const a of people(access)) {
    if (a.webId === owner) continue;
    add(a.webId, grants(a.modes, access.inherits.agents.find((b) => b.webId === a.webId)?.modes), [a.webId]);
  }
  return found;
}

/** Whether the save took any access away from anyone on a folder. */
export const tookAway = ({ url, before, saved }: Change) => url.endsWith("/") && someoneLost({ url, before, after: saved });

export const isIn = (url: string, at: string) => url === at || (at.endsWith("/") && url.startsWith(at));

/**
 * Looks inside the folders of `changes` (the first holds the others), and at
 * what was `moved` out of them. Null when nobody is shut out any more. It
 * stops, within its limit, as soon as it is no longer `wanted`.
 */
export async function stillOpen(changes: Change[], moved: Moved[], owner: string, podUrl: string, wanted: () => boolean): Promise<Found | null> {
  const found: Found = { open: [], check: [], complete: true };
  const losses: Loss[] = [];
  /** Where an item was when the folder was closed. */
  const origin = (url: string) => moved.reduceRight((at, m) => (isIn(at, m.to) ? m.from + at.slice(m.to.length) : at), url);

  let over = false;
  const go = () => !over && wanted();
  const each = async <T>(all: T[], one: (item: T) => Promise<void>) => {
    let next = 0;
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      while (next < all.length && go()) await one(all[next++]);
    }));
    if (next < all.length) found.complete = false;
  };
  const checkOne = async (place: Place): Promise<void> => {
    try {
      // Read as nobody: an `.acl` where not even you are named is not one this app understands.
      const access = await readAccess(place.url, "");
      const above = losses.filter((l) => [place.url, origin(place.url)].some((u) => u.startsWith(l.url) && u !== l.url));
      if (over || access.inherited || !above.length) return;
      const nobody = !access.agents.length && !access.public.length && !access.authenticated.length;
      if (access.unknown.length || nobody) found.check.push(place);
      const who = stillIn(access, place.url.endsWith("/"), above, owner);
      if (who.length) found.open.push({ ...place, who });
    } catch (err) {
      if (over) return;
      // The Turtle parser says where it stopped: rules that were read, and make no sense.
      if ((err as { context?: unknown }).context) found.check.push(place);
      found.complete = false;
    }
  };
  const walk = async (): Promise<void> => {
    for (const { url, before, saved, gone } of changes) {
      // The rules as they are now, whichever way they were saved.
      const now = gone ? null : await effectiveAccess(url, owner, podUrl).catch(() => null);
      const loss = { url, before, after: now?.access ?? saved };
      if (!someoneLost(loss)) continue;
      losses.push(loss);
      if ((!now && !gone) || before.unclear) found.complete = false;
    }
    if (!losses.length) return;
    const seen = new Set<string>();
    const out = moved.filter((m) => changes[0].gone || !isIn(m.to, changes[0].url)).map((m) => ({ url: m.to, path: nameOf(m.to) }));
    await each(out, checkOne);
    let level: Place[] = [...(changes[0].gone ? [] : [{ url: changes[0].url, path: "" }]), ...out.filter((o) => o.url.endsWith("/"))];
    while (level.length && go()) {
      const items: Place[] = [];
      await each(level, async (folder) => {
        try {
          for (const item of await listFolder(folder.url)) {
            if (seen.has(item.url)) continue;
            seen.add(item.url);
            items.push({ url: item.url, path: folder.path + item.name });
          }
        } catch {
          found.complete = false;
        }
      });
      const room = LIMIT - (seen.size - items.length);
      if (items.length > room) found.complete = false;
      const taken = items.slice(0, Math.max(0, room));
      await each(taken, checkOne);
      level = taken.filter((i) => i.url.endsWith("/"));
    }
    if (level.length) found.complete = false;
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([walk(), new Promise<void>((done) => (timer = setTimeout(done, LIMIT_MS))).then(() => void (found.complete = false))]);
  clearTimeout(timer);
  over = true;
  if (!losses.length && found.complete) return null;
  if (found.check.length) found.complete = false;
  const byPath = (a: Place, b: Place) => a.path.localeCompare(b.path, undefined, { numeric: true });
  found.open.sort(byPath);
  found.check.sort(byPath);
  return found;
}
