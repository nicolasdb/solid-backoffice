import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * What inside a folder still lets in someone who just lost access, against a
 * pod held in memory: acl.ts, files.ts and read.ts are the real ones.
 */
const POD = "https://pod.example/amina/";
const ME = POD + "profile/card#me";
const INES = "https://pod.example/ines/profile/card#me";
const BOB = "https://pod.example/bob/profile/card#me";
const F = POD + "notes/";

let pod: Record<string, string | number> = {};
let hang: string | null = null;
let atOnce = 0;
let most = 0;
let asked: string[] = [];

vi.mock("./auth", () => ({
  authFetch: async (url: string, init: RequestInit = {}) => {
    asked.push(`${init.method ?? "GET"} ${url}`);
    most = Math.max(most, ++atOnce);
    await new Promise((r) => setTimeout(r, 0));
    if (hang === url) await new Promise(() => {});
    atOnce--;
    const headers = { Link: `<${url}.acl>; rel="acl"`, "Content-Type": "text/turtle" };
    if (init.method === "HEAD") return new Response(null, { headers });
    const doc = pod[url];
    if (doc === 0) throw new TypeError("Failed to fetch");
    if (typeof doc === "number") return new Response(null, { status: doc, headers });
    return new Response(doc ?? null, { status: doc === undefined ? 404 : 200, headers });
  },
}));

const { forgetAclLocations, parseAcl } = await import("./acl");
const { forgetReads } = await import("./read");
const { LIMIT, LIMIT_MS, stillOpen } = await import("./still-open");

const ANYONE = "acl:agentClass <http://xmlns.com/foaf/0.1/Agent>";
const SIGNED_IN = "acl:agentClass acl:AuthenticatedAgent";
const named = (w: string) => `acl:agent <${w}>`;
type Grant = [who: string, modes: string, where?: "here"];
function acl(url: string, ...grants: Grant[]): string {
  const rule = ([who, modes, where]: Grant, i: number) =>
    `<#g${i}> a acl:Authorization; ${who}; acl:accessTo <${url}>; ${url.endsWith("/") && !where ? `acl:default <${url}>; ` : ""}acl:mode ${modes.split(" ").map((m) => "acl:" + m).join(", ")}.`;
  return ["@prefix acl: <http://www.w3.org/ns/auth/acl#>.", ...([[named(ME), "Read Write Control"], ...grants] as Grant[]).map(rule)].join("\n");
}
const rules = (url: string, ...grants: Grant[]) => parseAcl(acl(url, ...grants), url + ".acl", url, ME);
const own = (path: string, ...grants: Grant[]) => (pod[F + path + ".acl"] = acl(F + path, ...grants));
/** Files and folders under F, from their paths. */
function tree(...paths: string[]): void {
  const inside = new Map<string, Set<string>>([[F, new Set()]]);
  for (const path of paths) {
    let at = F;
    for (const step of path.match(/[^/]+\/?/g)!) {
      inside.get(at)!.add(at + step);
      at += step;
      if (at.endsWith("/") && !inside.has(at)) inside.set(at, new Set());
    }
  }
  for (const [url, items] of inside) pod[url] = [...items].map((i) => `<${url}> <http://www.w3.org/ns/ldp#contains> <${i}>.`).join("\n");
}
/** The folder went from `was` to `now`: what is found, in words. */
async function look(was: Grant[], now: Grant[], wanted = () => true, moved: { from: string; to: string }[] = []) {
  pod[F + ".acl"] = acl(F, ...now);
  const found = await stillOpen([{ url: F, before: rules(F, ...was), saved: rules(F, ...now) }], moved, ME, POD, wanted);
  return found && { ...found, open: found.open.map((o) => `${o.path}: ${o.who.map((w) => `${w.who} ${w.modes}`).join("; ")}`), check: found.check.map((c) => c.path) };
}

beforeEach(() => {
  pod = {};
  hang = null;
  asked = [];
  atOnce = most = 0;
  forgetReads();
  forgetAclLocations();
});
afterEach(() => vi.useRealTimers());

describe("what is still open inside", () => {
  it("names items with rules of their own at any depth, and only those", async () => {
    tree("a.md", "closed.md", "sub/deep/b.md", "follows.md");
    own("a.md", [ANYONE, "Read"]);
    own("closed.md");
    own("sub/deep/b.md", [ANYONE, "Read"]);
    expect(await look([[ANYONE, "Read"]], [])).toEqual({ open: ["a.md: public read", "sub/deep/b.md: public read"], check: [], complete: true });
  });

  it("names a folder with rules of its own, and looks below it too", async () => {
    tree("sub/closed.md", "sub/open.md");
    own("sub/", [ANYONE, "Read"]);
    own("sub/closed.md");
    own("sub/open.md", [ANYONE, "Read"]);
    expect((await look([[ANYONE, "Read"]], []))!.open).toEqual(["sub/: public read", "sub/open.md: public read"]);
  });

  it("does not call open a folder that only shows its list", async () => {
    tree("sub/a.md");
    own("sub/", [ANYONE, "Read", "here"]);
    expect(await look([[ANYONE, "Read"]], [])).toEqual({ open: [], check: [], complete: true });
  });

  it("a person who was removed: by name, through anyone, through anyone signed in; nobody else", async () => {
    tree("named.md", "public.md", "signed.md", "bob.md");
    own("named.md", [named(INES), "Read"]);
    own("public.md", [ANYONE, "Read"], [named(INES), "Read"]);
    own("signed.md", [SIGNED_IN, "Read"]);
    own("bob.md", [named(BOB), "Read"]);
    expect((await look([[named(INES), "Read"]], []))!.open).toEqual([`named.md: ${INES} read`, "public.md: public read", "signed.md: authenticated read"]);
  });

  it("public taken off: someone named only inside lost the folder too", async () => {
    tree("bob.md");
    own("bob.md", [named(BOB), "Read"]);
    expect((await look([[ANYONE, "Read"]], []))!.open).toEqual([`bob.md: ${BOB} read`]);
    expect((await look([[ANYONE, "Read"]], [[named(BOB), "Read"]]))!.open).toEqual([]);
  });

  it("lost reading: what can still be changed is open too, with all each one can do", async () => {
    tree("w-anyone.md", "w-ines.md", "both.md");
    own("w-anyone.md", [ANYONE, "Write"]);
    own("w-ines.md", [named(INES), "Write"]);
    own("both.md", [ANYONE, "Read"], [named(INES), "Read Write"]);
    expect((await look([[ANYONE, "Read"], [named(INES), "Read"]], []))!.open).toEqual([
      `both.md: public read; ${INES} read,write`, "w-anyone.md: public write", `w-ines.md: ${INES} write`]);
  });

  it("an item moved out of the folder is still looked at, and what it holds", async () => {
    tree("a.md");
    const out = POD + "other/box/";
    pod[out] = `<${out}> <http://www.w3.org/ns/ldp#contains> <${out}b.md>.`;
    pod[out + "b.md.acl"] = acl(out + "b.md", [ANYONE, "Read"]);
    const moved = [{ from: F + "box/", to: out }];
    expect(await look([[ANYONE, "Read"]], [], () => true, moved)).toEqual({ open: ["box/b.md: public read"], check: [], complete: true });
  });

  it("the folder is deleted: only what was moved out of it is looked at, and that is complete", async () => {
    const out = POD + "other/a.md";
    pod[out + ".acl"] = acl(out, [ANYONE, "Read"]);
    const change = { url: F, before: rules(F, [ANYONE, "Read"]), saved: rules(F), gone: true };
    const found = await stillOpen([change], [{ from: F + "a.md", to: out }], ME, POD, () => true);
    expect(found).toEqual({ open: [{ url: out, path: "a.md", who: [{ who: "public", modes: ["read"] }] }], check: [], complete: true });
    expect(asked.filter((a) => a.includes(F))).toEqual([]);
  });

  it("can edit became can read: every item with rules of its own that still lets them read or change", async () => {
    tree("read.md", "edit.md");
    own("read.md", [named(INES), "Read"]);
    own("edit.md", [named(INES), "Read Write"]);
    expect((await look([[named(INES), "Read Append Write"]], [[named(INES), "Read"]]))!.open).toEqual([`edit.md: ${INES} read,write`, `read.md: ${INES} read`]);
  });

  it("a message box only when adding is what was taken", async () => {
    tree("inbox/");
    own("inbox/", [SIGNED_IN, "Append"]);
    expect((await look([[ANYONE, "Read"]], []))!.open).toEqual([]);
    expect((await look([[SIGNED_IN, "Append"]], []))!.open).toEqual(["inbox/: authenticated append"]);
  });

  it("control of an item lets back in", async () => {
    tree("a.md");
    own("a.md", [named(INES), "Control"]);
    expect((await look([[named(INES), "Read"]], []))!.open).toEqual([`a.md: ${INES} control`]);
  });

  it("nothing lost: no look, no word, even when the rules cannot be read again", async () => {
    tree("a.md");
    own("a.md", [ANYONE, "Read"]);
    expect(await look([], [[ANYONE, "Read"]])).toBeNull();
    expect(await look([[named(INES), "Read"], [ANYONE, "Read"]], [[ANYONE, "Read"]])).toBeNull(); // still in, as anyone
    expect(asked.some((r) => r.includes("a.md"))).toBe(false);
    const again = { url: F, before: rules(F), saved: rules(F, [ANYONE, "Read"]) };
    pod[F + ".acl"] = 0;
    expect(await stillOpen([again], [], ME, POD, () => true)).toBeNull();
    // Something was lost: what was saved is known, the look goes on and says it is not sure.
    const found = await stillOpen([{ ...again, before: rules(F, [named(INES), "Read"]), saved: rules(F) }], [], ME, POD, () => true);
    expect(found).toMatchObject({ open: [{ path: "a.md" }], complete: false });
  });

  it("several saves: each looks only under its own folder", async () => {
    tree("a.md", "sub/b.md");
    own("a.md", [named(INES), "Read"]);
    own("sub/", [named(BOB), "Read"]);
    own("sub/b.md", [named(INES), "Read"], [named(BOB), "Read"]);
    pod[F + ".acl"] = acl(F, [named(INES), "Read"]);
    pod[F + "sub/.acl"] = acl(F + "sub/");
    const found = await stillOpen([
      { url: F, before: rules(F, [ANYONE, "Read"], [named(INES), "Read"]), saved: rules(F) },
      { url: F + "sub/", before: rules(F + "sub/", [named(INES), "Read"]), saved: rules(F + "sub/") },
    ], [], ME, POD, () => true);
    expect(found!.open.map((o) => [o.path, o.who.map((w) => w.who)])).toEqual([["sub/b.md", [INES, BOB]]]);
  });
});

describe("never surer than what was read", () => {
  const lost: [Grant[], Grant[]] = [[[ANYONE, "Read"]], []];

  it("rules it does not understand: named, and not complete", async () => {
    tree("group.md", "broken.md", "nobody.md");
    pod[F + "group.md.acl"] = acl(F + "group.md") + `\n<#x> a acl:Authorization; acl:agentGroup <https://x.example/g#us>; acl:accessTo <${F}group.md>; acl:mode acl:Read.`;
    pod[F + "broken.md.acl"] = "this is not Turtle";
    pod[F + "nobody.md.acl"] = "<#policy> a <http://www.w3.org/ns/solid/acp#Policy>.";
    expect(await look(...lost)).toEqual({ open: [], check: ["broken.md", "group.md", "nobody.md"], complete: false });
  });

  for (const [what, status] of [["401", 401], ["403", 403], ["500", 500], ["offline", 0]] as const) {
    it(`rules or a folder that cannot be read (${what}): not complete`, async () => {
      tree("a.md", "b.md");
      own("b.md", [ANYONE, "Read"]);
      pod[F + "a.md.acl"] = status;
      expect(await look(...lost)).toEqual({ open: ["b.md: public read"], check: [], complete: false });
      delete pod[F + "a.md.acl"];
      tree("sub/c.md", "b.md");
      pod[F + "sub/"] = status;
      expect(await look(...lost)).toEqual({ open: ["b.md: public read"], check: [], complete: false });
    });
  }

  it("a hand edit of a rule it does not understand: anyone may have lost access", async () => {
    tree("a.md");
    own("a.md", [ANYONE, "Read"]);
    pod[F + ".acl"] = acl(F);
    const found = await stillOpen([{ url: F, before: { ...rules(F), unclear: true }, saved: rules(F) }], [], ME, POD, () => true);
    expect(found).toMatchObject({ open: [{ path: "a.md" }], complete: false });
  });

  it("stops at the limit, a few requests at a time, and says so", async () => {
    const names = Array.from({ length: LIMIT + 1 }, (_, i) => `f${i}.md`);
    tree(...names.slice(0, LIMIT));
    expect((await look(...lost))!.complete).toBe(true);
    tree(...names);
    asked = [];
    expect((await look(...lost))!.complete).toBe(false);
    expect(asked.filter((r) => /f\d+\.md\.acl/.test(r))).toHaveLength(LIMIT);
    expect(most).toBeLessThanOrEqual(4);
  });

  it("stops after a while when the server does not answer, with what it has", async () => {
    vi.useFakeTimers();
    tree("a.md", "slow.md");
    own("a.md", [ANYONE, "Read"]);
    hang = F + "slow.md.acl";
    const looked = look(...lost);
    await vi.advanceTimersByTimeAsync(LIMIT_MS + 100);
    expect(await looked).toEqual({ open: ["a.md: public read"], check: [], complete: false });
  });

  it("the folder's own rules never answer: the same limit, and not complete", async () => {
    vi.useFakeTimers();
    tree("a.md");
    hang = F + ".acl";
    const looked = look(...lost);
    await vi.advanceTimersByTimeAsync(LIMIT_MS + 100);
    expect(await looked).toEqual({ open: [], check: [], complete: false });
  });

  it("stops asking once nobody waits for it, and never calls that complete", async () => {
    tree("a.md", "b.md");
    expect((await look(...lost, () => false))!.complete).toBe(false);
    expect(asked.some((r) => r.includes("a.md"))).toBe(false);
  });
});
