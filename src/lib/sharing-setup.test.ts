import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * "Turn on sharing": the agent's folders and rules first, in the set-up's
 * order and with its rules, collective.ttl last in one conditional write.
 * Against a real server: test/pods/setup.test.ts.
 */
type Rules = { agents: { webId: string; modes: string[] }[]; public: string[]; authenticated: string[] };
const calls: string[] = [];
const present = new Set<string>();
const acls = new Map<string, Rules>();
const docs = new Map<string, { text: string; etag: string }>();
let version = 0;
let failAt: string | null = null;
let onRules: ((url: string) => void) | null = null;

vi.mock("./pod", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./pod")>()),
  ensureContainer: async (url: string) => {
    calls.push(`create ${url}`);
    present.add(url);
  },
  exists: async (url: string) => present.has(url),
}));
vi.mock("./files", async (importOriginal) => {
  const real = await importOriginal<typeof import("./files")>();
  return {
    ...real,
    createOnly: async (url: string, body: string) => {
      if (present.has(url) || docs.has(url)) throw real.fileError("exists", "already there", 412);
      calls.push(`create ${url}`);
      docs.set(url, { text: body, etag: String(++version) });
    },
    followedBy: async () => ({ from: "", access: { agents: [], public: [], authenticated: [] } }),
  };
});
vi.mock("./acl", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./acl")>()),
  getAccess: async (url: string) => {
    const own = acls.get(url);
    return own ? { ...own, inherited: false, etag: "e", unknown: [] } : { agents: [], public: [], authenticated: [], inherited: true, etag: null, unknown: [] };
  },
  setAccess: async (url: string, _owner: string, next: Rules, basedOn: string | null) => {
    if (!present.has(url)) throw new Error(`rules on missing ${url}`);
    if (url === failAt) throw new Error(`rules ${url} failed`);
    onRules?.(url);
    calls.push(`rules ${url}${basedOn ? " (added)" : ""}`);
    acls.set(url, next);
  },
}));
vi.mock("./conditional", () => ({
  readWithEtag: async (url: string) => {
    const doc = docs.get(url);
    if (!doc) throw Object.assign(new Error("404"), { status: 404, code: "read-failed" });
    return { ...doc };
  },
  writeIfMatch: async (url: string, text: string, etag: string | null) => {
    if (docs.get(url)?.etag !== etag) throw Object.assign(new Error("412"), { status: 412, code: "write-failed" });
    calls.push(`write ${url}`);
    docs.set(url, { text, etag: String(++version) });
  },
}));
vi.mock("./auth", () => ({ authFetch: vi.fn() }));

const setup = await import("./setup");
const { turnOnSharing, withSharing } = await import("./sharing-setup");
const { parseCollectiveConfig } = await import("./collective");

const POD = "https://pod.example/club/";
const OWNER = POD + "profile/card#me";
const AGENT = POD + "profile/brochette#me";
const MEMBER = "https://pod.example/amina/profile/card#me";
const ENTRY = POD + "collective.ttl";
const README = POD + "collective/README.md";
const ONLY = { slug: "club", name: "Club", sharing: false };
const rel = (c: string) => c.replace(POD, "");
const collective = () => parseCollectiveConfig(docs.get(ENTRY)!.text, ENTRY);

beforeEach(() => {
  calls.length = 0;
  present.clear();
  acls.clear();
  docs.clear();
  failAt = null;
  onRules = null;
  for (const p of ["inbox/", "collective/", "collective/guide/"]) present.add(POD + p);
  acls.set(POD + "inbox/", { agents: [], public: [], authenticated: ["append"] });
  acls.set(POD + "collective/", { agents: [{ webId: MEMBER, modes: ["read"] }], public: [], authenticated: [] });
  acls.set(POD + "collective/guide/", { agents: [], public: ["read"], authenticated: [] });
  // A comment and a hand-written line, to check they stay.
  docs.set(ENTRY, { text: setup.buildCollectiveTtl(ONLY, POD) + "# ours\n<#club> <https://schema.org/url> <https://club.example/>.\n", etag: "t0" });
  docs.set(README, { text: setup.collectiveReadme(ONLY), etag: "r0" });
});

const FOLDERS = ["snapshots/", "confrontations/", "actions/", "briefs/", "principles/"];
const ORDER = [
  "rules inbox/ (added)",
  "rules collective/ (added)",
  ...FOLDERS.flatMap((f) => [`create collective/${f}`, `rules collective/${f}`]),
  "write collective/README.md",
  "write collective.ttl",
];

describe("turnOnSharing", () => {
  it("makes the agent's folders with the set-up's rules, then writes collective.ttl last", async () => {
    const before = docs.get(ENTRY)!.text;
    await turnOnSharing(collective(), OWNER, AGENT);
    expect(calls.map(rel)).toEqual(ORDER);

    const after = docs.get(ENTRY)!.text;
    expect(after.startsWith(before)).toBe(true); // everything else kept as it is
    expect(parseCollectiveConfig(after, ENTRY)).toMatchObject({ sharing: true, agent: AGENT, group: ENTRY + "#club" });
    expect(after).toContain(`<${POD}collective/principles/>`);

    const r = ["read"];
    const rw = ["read", "append", "write"];
    expect(acls.get(POD + "collective/")!.agents).toEqual([{ webId: MEMBER, modes: r }, { webId: AGENT, modes: r }]); // merged, never dropped
    expect(acls.get(POD + "inbox/")).toEqual({ agents: [{ webId: AGENT, modes: r }], public: [], authenticated: ["append"] });
    expect(acls.get(POD + "collective/snapshots/")!.agents).toEqual([{ webId: AGENT, modes: rw }]);
    for (const f of ["confrontations/", "actions/", "briefs/", "principles/"]) {
      expect(acls.get(POD + "collective/" + f)!.agents).toEqual([{ webId: AGENT, modes: r }]);
    }
    expect(docs.get(README)!.text).toBe(setup.collectiveReadme({ ...ONLY, sharing: true, agent: AGENT }));
  });

  it("runs again as a no-op, saying nothing changed", async () => {
    await turnOnSharing(collective(), OWNER, AGENT);
    const n = calls.length;
    const seen: boolean[] = [];
    await turnOnSharing(collective(), OWNER, AGENT, (p) => seen.push(p.changed));
    expect(calls.length).toBe(n);
    expect(seen).toHaveLength(ORDER.length);
    expect(seen.every((c) => !c)).toBe(true);
  });

  it("finishes after a failure: collective.ttl is still without sharing, so the step stays", async () => {
    failAt = POD + "collective/briefs/";
    await expect(turnOnSharing(collective(), OWNER, AGENT)).rejects.toThrow(/failed/);
    expect(collective().sharing).toBe(false);
    const before = calls.length;
    failAt = null;
    await turnOnSharing(collective(), OWNER, AGENT);
    expect(calls.slice(before).map(rel)).toEqual(ORDER.slice(ORDER.indexOf("rules collective/briefs/")));
    expect(collective().sharing).toBe(true);
  });

  it("leaves a README the collective edited as it is", async () => {
    docs.set(README, { text: "# Our own words\n", etag: "r1" });
    await turnOnSharing(collective(), OWNER, AGENT);
    expect(docs.get(README)!.text).toBe("# Our own words\n");
    expect(calls.map(rel)).not.toContain("write collective/README.md");
  });

  it("refuses when collective.ttl changed since it was read, and leaves it as it is", async () => {
    // Someone edits collective.ttl while the folders are being made.
    onRules = (url) => {
      if (url === POD + "collective/principles/") docs.set(ENTRY, { text: docs.get(ENTRY)!.text + "# edited\n", etag: "t9" });
    };
    await expect(turnOnSharing(collective(), OWNER, AGENT)).rejects.toThrow(/changed since it was read/);
    expect(docs.get(ENTRY)!.text.endsWith("# edited\n")).toBe(true);
    expect(collective().sharing).toBe(false);
    expect(calls.map(rel)).not.toContain("write collective.ttl");
  });

  it("refuses another agent than the one collective.ttl names, before any write", async () => {
    const other = "https://pod.example/x/profile/card#me";
    docs.set(ENTRY, { text: docs.get(ENTRY)!.text + `<#club> <https://w3id.org/solid-collective/vocab#agent> <${other}>.\n`, etag: "t1" });
    await expect(turnOnSharing(collective(), OWNER, AGENT)).rejects.toThrow(/already names/);
    expect(calls).toEqual([]);
    await turnOnSharing(collective(), OWNER, other); // the one it names is fine
    expect(parseCollectiveConfig(docs.get(ENTRY)!.text, ENTRY)).toMatchObject({ sharing: true, agent: other });
  });

  it("refuses a collective found by its config.ttl, and a bad WebID", async () => {
    await expect(turnOnSharing({ ...collective(), layout: "root" }, OWNER, AGENT)).rejects.toThrow(/new layout/);
    await expect(turnOnSharing(collective(), OWNER, "not a webid")).rejects.toThrow(/WebID/);
    expect(calls).toEqual([]);
  });
});

describe("withSharing", () => {
  it("adds only what is missing", () => {
    const text = docs.get(ENTRY)!.text;
    const once = withSharing(text, ENTRY, ENTRY + "#club", AGENT)!;
    expect(withSharing(once, ENTRY, ENTRY + "#club", AGENT)).toBeNull();
  });
});
