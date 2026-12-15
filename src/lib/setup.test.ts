import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * Setting up a collective. The pure parts as they are; the writes for their
 * ORDER (every container's rules before anything inside it, collective.ttl
 * last) and for what a second run does after a failure (finishes, overwrites
 * nothing, removes no grant). Against a real server: test/pods/setup.test.ts.
 */
type Rules = { agents: { webId: string; modes: string[] }[]; public: string[]; authenticated: string[] };
const calls: string[] = [];
const present = new Set<string>();
const acls = new Map<string, Rules>();
let failAt: string | null = null;
let running: unknown = null;
/** The `ldp:inbox` the owner's profile names. */
let inbox: string | null = null;
const listings = new Map<string, string[]>();

function step(name: string): void {
  if (failAt && name === failAt) throw new Error(`${name} failed`);
  calls.push(name);
}

vi.mock("./pod", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./pod")>()),
  ensureContainer: async (url: string) => {
    if (present.has(url)) return;
    step(`create ${url}`);
    present.add(url);
  },
  exists: async (url: string) => present.has(url),
}));
vi.mock("./files", async (importOriginal) => {
  const real = await importOriginal<typeof import("./files")>();
  return {
    ...real,
    createOnly: async (url: string) => {
      if (present.has(url)) throw real.fileError("exists", "already there", 412);
      step(`create ${url}`);
      present.add(url);
    },
    listFolder: async (url: string) => {
      const items = listings.get(url);
      if (!items) throw new Error(`Could not read ${url} (404).`);
      return items.map((u) => ({ url: u, name: u, isFolder: u.endsWith("/"), modified: null, size: null, type: null }));
    },
    followedBy: async () => ({ from: "", access: { agents: [], public: [], authenticated: ["read"] } }),
  };
});
vi.mock("./acl", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./acl")>()),
  readAccess: async (url: string) => {
    const own = acls.get(url);
    return own ? { ...own, inherited: false } : { agents: [], public: [], authenticated: [], inherited: true };
  },
  getAccess: async (url: string) => {
    const own = acls.get(url);
    return own ? { ...own, inherited: false, etag: "e", unknown: [] } : { agents: [], public: [], authenticated: [], inherited: true, etag: null, unknown: [] };
  },
  setAccess: async (url: string, _owner: string, next: Rules, basedOn: string | null) => {
    if (!present.has(url)) throw new Error(`rules on missing ${url}`);
    step(`rules ${url}${basedOn ? " (added)" : ""}`);
    acls.set(url, next);
  },
}));
vi.mock("./auth", () => ({
  authFetch: async (url: string) => new Response(served.get(url) ?? "", { status: served.has(url) ? 200 : 404 }),
}));
const served = new Map<string, string>();
vi.mock("./collective", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./collective")>()),
  findRunCollective: async () => running,
  readOwnProfile: async () => ({ name: null, memberOf: [], delegates: [], inbox }),
  updateOwnProfile: async () => {
    step("profile inbox");
    inbox = POD + "inbox/";
  },
}));

const setup = await import("./setup");
const { parseCollectiveConfig, parseRoster } = await import("./collective");
const { addMemberText, memberReadTargets } = await import("./admin");

const POD = "https://pod.example/mom/";
const OWNER = POD + "profile/card#me";
const AGENT = POD + "profile/pull#me";
const CONF = "https://pod.example/other/profile/card#me";
const SHARING = { slug: "mom", name: 'Maps "of" Making', slogan: "Map it", sharing: true, agent: AGENT, confronters: [CONF, CONF] };
const ONLY = { slug: "mom", name: "Maps of Making", sharing: false };
const rel = (c: string) => c.replace(POD, "");

beforeEach(() => {
  calls.length = 0;
  present.clear();
  acls.clear();
  failAt = null;
  running = null;
  inbox = null;
});

describe("buildCollectiveTtl", () => {
  it("round-trips through the parser, with sharing", () => {
    const c = parseCollectiveConfig(setup.buildCollectiveTtl(SHARING, POD), POD + "collective.ttl");
    expect(c).toMatchObject({
      layout: "collective",
      group: POD + "collective.ttl#mom",
      name: 'Maps "of" Making',
      slogan: "Map it",
      roster: POD + "collective/members.ttl",
      inbox: POD + "inbox/",
      sharing: true,
      agent: AGENT,
    });
  });

  it("round-trips without sharing, naming no agent", () => {
    const ttl = setup.buildCollectiveTtl(ONLY, POD);
    expect(parseCollectiveConfig(ttl, POD + "collective.ttl")).toMatchObject({ layout: "collective", sharing: false, name: "Maps of Making" });
    expect(ttl).not.toMatch(/sc:agent|sc:procedures|sc:confronter/);
  });

  it("names each confronter once", () => {
    expect(setup.buildCollectiveTtl(SHARING, POD).match(/sc:confronter/g)).toHaveLength(1);
  });

  it("starts a members list the admin side can add to", () => {
    const roster = POD + "collective/members.ttl";
    const group = POD + "collective.ttl#mom";
    const text = addMemberText(setup.MEMBERS_TTL, roster, group, CONF, "other");
    expect(parseRoster(text, roster, group)).toEqual([CONF]);
  });
});

describe("checkChoices", () => {
  it("takes a slug of lowercase letters, digits and single hyphens", () => {
    for (const ok of ["mom", "open-fab", "a1"]) expect(setup.slugProblem(ok)).toBeNull();
    for (const bad of ["", "Mom", "-mom", "mom-", "mo--m", "mo m", "mo/m", "mo#m", "é"]) expect(setup.slugProblem(bad)).not.toBeNull();
  });

  it("needs a valid agent with sharing, and valid confronters", () => {
    expect(() => setup.checkChoices({ ...SHARING, agent: "" })).toThrow(/agent/);
    expect(() => setup.checkChoices({ ...SHARING, confronters: ["not a webid"] })).toThrow(/WebID/);
    expect(() => setup.checkChoices({ ...ONLY, name: " " })).toThrow(/title/);
    expect(() => setup.checkChoices(ONLY)).not.toThrow();
  });
});

describe("setupPlan", () => {
  it("gives each WebID one grant, merging the modes of a puller who also confronts", () => {
    const plan = setup.setupPlan(POD, { ...SHARING, confronters: [AGENT] });
    const conf = plan.find((s) => s.kind === "rules" && rel(s.url) === "collective/confrontations/");
    expect(conf && conf.kind === "rules" && conf.rules.agents).toEqual([{ webId: AGENT, modes: ["read", "append", "write"] }]);
  });

  it("follows ADR 006 §10's table", () => {
    const rules = Object.fromEntries(
      setup.setupPlan(POD, SHARING).flatMap((s) => (s.kind === "rules" ? [[rel(s.url), s.rules]] : []))
    );
    const r = ["read"];
    const rw = ["read", "append", "write"];
    expect(rules["inbox/"]).toEqual({ agents: [{ webId: AGENT, modes: r }], public: [], authenticated: ["append"] });
    expect(rules["collective/"].agents).toEqual([{ webId: AGENT, modes: r }, { webId: CONF, modes: r }]);
    expect(rules["collective/snapshots/"].agents).toEqual([{ webId: AGENT, modes: rw }, { webId: CONF, modes: r }]);
    for (const f of ["confrontations/", "actions/", "briefs/"]) {
      expect(rules["collective/" + f].agents).toEqual([{ webId: AGENT, modes: r }, { webId: CONF, modes: rw }]);
    }
    expect(rules["collective/principles/"].agents).toEqual([{ webId: AGENT, modes: r }, { webId: CONF, modes: r }]);
    expect(rules["collective/guide/"]).toEqual({ agents: [], public: r, authenticated: [] });
    expect(rules["collective.ttl"]).toEqual({ agents: [], public: r, authenticated: [] });
    expect(rules["collective/members.ttl"]).toBeUndefined(); // follows collective/
  });
});

describe("setUpCollective", () => {
  const SHARING_ORDER = [
    "create inbox/",
    "rules inbox/",
    "create collective/",
    "rules collective/",
    "create collective/README.md",
    "create collective/members.ttl",
    ...["snapshots/", "confrontations/", "actions/", "briefs/", "principles/"].flatMap((f) => [
      `create collective/${f}`,
      `rules collective/${f}`,
    ]),
    "create collective/guide/",
    "rules collective/guide/",
    "create collective/guide/README.md",
    "create collective.ttl",
    "rules collective.ttl",
    "profile inbox",
  ];

  it("writes in the pinned order, with sharing", async () => {
    await setup.setUpCollective(POD, OWNER, SHARING);
    expect(calls.map((c) => c.replace(POD, ""))).toEqual(SHARING_ORDER);
  });

  it("writes only the membership half without sharing", async () => {
    await setup.setUpCollective(POD, OWNER, ONLY);
    expect(calls.map((c) => c.replace(POD, ""))).toEqual([
      "create inbox/",
      "rules inbox/",
      "create collective/",
      "rules collective/",
      "create collective/README.md",
      "create collective/members.ttl",
      "create collective/guide/",
      "rules collective/guide/",
      "create collective/guide/README.md",
      "create collective.ttl",
      "rules collective.ttl",
      "profile inbox",
    ]);
    expect(acls.get(POD + "collective/")).toEqual({ agents: [], public: [], authenticated: [] });
  });

  it("adds integrator/ with ideas/, voices/, comments/, links/, answers/ on request: owner-only rules on integrator/, written before anything inside; the five inherit", async () => {
    await setup.setUpCollective(POD, OWNER, { ...ONLY, integrator: true });
    const made = calls.map(rel);
    expect(made.indexOf("rules integrator/")).toBeGreaterThan(made.indexOf("create integrator/"));
    expect(acls.get(POD + "integrator/")).toEqual({ agents: [], public: [], authenticated: [] });
    for (const f of ["ideas/", "voices/", "comments/", "links/", "answers/"]) {
      expect(made.indexOf(`create integrator/${f}`), f).toBeGreaterThan(made.indexOf("rules integrator/"));
      expect(made, f).not.toContain(`rules integrator/${f}`); // a rule of its own would hide the member's
    }
  });

  it("makes no integrator/ unless asked", async () => {
    await setup.setUpCollective(POD, OWNER, ONLY);
    expect(calls.some((c) => c.includes("integrator"))).toBe(false);
  });

  it("never writes inside a container before its rules", async () => {
    await setup.setUpCollective(POD, OWNER, SHARING);
    const at = (c: string) => calls.findIndex((x) => x === c);
    for (const c of calls.filter((x) => x.startsWith("create "))) {
      const url = c.slice("create ".length);
      const parent = new URL(url.endsWith("/") ? ".." : ".", url).href;
      if (parent === POD) continue;
      expect(at(`rules ${parent}`), c).toBeLessThan(at(c));
    }
  });

  it("finishes after a failure, overwriting nothing and removing no grant", async () => {
    failAt = `rules ${POD}collective/briefs/`;
    await expect(setup.setUpCollective(POD, OWNER, SHARING)).rejects.toThrow(/failed/);
    const before = calls.length;
    failAt = null;
    await setup.setUpCollective(POD, OWNER, SHARING);
    const again = calls.slice(before).map((c) => c.replace(POD, ""));
    expect(again).toEqual(SHARING_ORDER.slice(SHARING_ORDER.indexOf("rules collective/briefs/")));
    // A third run writes nothing at all, and says so.
    const n = calls.length;
    const seen: boolean[] = [];
    await setup.setUpCollective(POD, OWNER, SHARING, (p) => seen.push(p.changed));
    expect(calls.length).toBe(n);
    expect(seen).toHaveLength(SHARING_ORDER.length);
    expect(seen.every((c) => !c)).toBe(true);
  });

  it("reports every step as written on a first run", async () => {
    const seen: boolean[] = [];
    await setup.setUpCollective(POD, OWNER, SHARING, (p) => seen.push(p.changed));
    expect(seen).toHaveLength(SHARING_ORDER.length);
    expect(seen.every(Boolean)).toBe(true);
  });

  it("adds the puller's Read to an existing inbox's rules, keeping its grants", async () => {
    const other = "https://pod.example/x/profile/card#me";
    present.add(POD + "inbox/");
    acls.set(POD + "inbox/", { agents: [{ webId: other, modes: ["read"] }], public: [], authenticated: ["append"] });
    await setup.setUpCollective(POD, OWNER, SHARING);
    expect(calls[0]).toBe(`rules ${POD}inbox/ (added)`);
    expect(acls.get(POD + "inbox/")).toEqual({
      agents: [{ webId: other, modes: ["read"] }, { webId: AGENT, modes: ["read"] }],
      public: [],
      authenticated: ["append"],
    });
  });

  it("starts an existing inbox without rules of its own from what it follows", async () => {
    present.add(POD + "inbox/");
    await setup.setUpCollective(POD, OWNER, ONLY);
    expect(acls.get(POD + "inbox/")).toEqual({ agents: [], public: [], authenticated: ["read", "append"] });
  });

  it("refuses a pod that runs another collective, finishes the same one", async () => {
    running = { name: "Other", configUrl: POD + "config.ttl", group: POD + "config.ttl#mom" };
    await expect(setup.setUpCollective(POD, OWNER, ONLY)).rejects.toThrow(/already runs/);
    expect(calls).toEqual([]);
    running = { name: "Maps", configUrl: POD + "collective.ttl", group: POD + "collective.ttl#mom" };
    await setup.setUpCollective(POD, OWNER, ONLY);
    expect(calls.length).toBeGreaterThan(0);
  });

  it("names the inbox in the owner's profile last, and keeps one already named", async () => {
    failAt = "profile inbox";
    await expect(setup.setUpCollective(POD, OWNER, ONLY)).rejects.toThrow(/failed/);
    expect(acls.get(POD + "collective.ttl")?.public).toEqual(["read"]); // the collective itself is whole
    failAt = null;
    inbox = "https://pod.example/elsewhere/inbox/";
    const before = calls.length;
    await setup.setUpCollective(POD, OWNER, ONLY);
    expect(calls.length).toBe(before);
    expect(inbox).toBe("https://pod.example/elsewhere/inbox/");
  });

  it("validates before any write", async () => {
    await expect(setup.setUpCollective(POD, OWNER, { ...SHARING, slug: "Bad Name" })).rejects.toThrow();
    expect(calls).toEqual([]);
  });
});

describe("accepting a member on the new layout", () => {
  it("grants on collective/ and skips the roster that follows it, sharing off", async () => {
    await setup.setUpCollective(POD, OWNER, ONLY);
    const c = parseCollectiveConfig(setup.buildCollectiveTtl(ONLY, POD), POD + "collective.ttl");
    expect(await memberReadTargets(c, OWNER)).toEqual([POD + "collective/"]);
  });
});

describe("a set-up left half-done", () => {
  const ENTRY = POD + "collective.ttl";

  it("reads the choices back from collective.ttl, confronters included", () => {
    const ttl = setup.buildCollectiveTtl(SHARING, POD);
    const c = parseCollectiveConfig(ttl, ENTRY);
    expect(setup.choicesFrom(c, ttl)).toEqual({ ...SHARING, confronters: [CONF] });
    expect(setup.choicesFrom(c).confronters).toEqual([]);
    const only = parseCollectiveConfig(setup.buildCollectiveTtl({ ...ONLY, description: "D" }, POD), ENTRY);
    expect(setup.choicesFrom(only)).toEqual({ ...ONLY, description: "D" });
  });

  it("is unfinished until collective.ttl is public, and finishing writes only that rule and the profile's inbox", async () => {
    failAt = `rules ${ENTRY}`;
    await expect(setup.setUpCollective(POD, OWNER, SHARING)).rejects.toThrow(/failed/);
    const ttl = setup.buildCollectiveTtl(SHARING, POD);
    const c = parseCollectiveConfig(ttl, ENTRY);
    expect(await setup.isSetUp(c, OWNER)).toBe(false);

    failAt = null;
    served.set(ENTRY, ttl);
    running = c;
    const before = calls.length;
    const seen: import("./setup").SetupProgress[] = [];
    await setup.finishSetUp(c, OWNER, (p) => seen.push(p));
    expect(calls.slice(before)).toEqual([`rules ${ENTRY}`, "profile inbox"]);
    expect(await setup.isSetUp(c, OWNER)).toBe(true);
    expect(setup.setUpLine(c.name, seen)).toBe('Maps "of" Making is set up: 8 folders, their rules, collective.ttl public.');
  });

  it("counts a config.ttl as set up: it was written by hand", async () => {
    expect(await setup.isSetUp({ layout: "root" } as never, OWNER)).toBe(true);
  });
});


describe("podAgents", () => {
  const POD = "https://kebab.pod.example/";
  it("suggests the pod's agents from profile/, leaving out card and a retired agent", async () => {
    const { podAgents } = await import("./setup");
    listings.set(POD + "profile/", [POD + "profile/card", POD + "profile/brochette", POD + "profile/old", POD + "profile/sub/"]);
    const f = async (url: string) => {
      const body: Record<string, string> = {
        [POD + "profile/brochette"]: '<#me> a foaf:Person; solid:oidcIssuer <https://pod.example/>; foaf:name "Brochette".',
        [POD + "profile/old"]: '<#me> a foaf:Person; foaf:name "Old"; rdfs:comment "Retired".',
      };
      return new Response(body[url] ?? "", { status: body[url] ? 200 : 404 });
    };
    expect(await podAgents(POD, f as typeof fetch)).toEqual([{ webId: POD + "profile/brochette#me", name: "Brochette" }]);
  });

  it("gives none, not an error, when profile/ cannot be read", async () => {
    const { podAgents } = await import("./setup");
    expect(await podAgents("https://nobody.pod.example/", (async () => new Response("", { status: 404 })) as typeof fetch)).toEqual([]);
  });
});
