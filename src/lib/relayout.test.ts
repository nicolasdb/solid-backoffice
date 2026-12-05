import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * Moving a collective to its own folder (ADR 006 §10, step 7). The order is
 * the design: the set-up up to collective.ttl (roster rewritten), each
 * member's Read, collective.ttl then public, config.ttl as the note at once,
 * then the old roster and folders. Pinned against a small in-memory server,
 * as move.test.ts does; against a real one: test/pods/admin.test.ts.
 */
const POD = "https://pod.example/of/";
const OWNER = POD + "profile/card#me";
const ALICE = "https://pod.example/alice/profile/card#me";
const ALICE_AGENT = "https://pod.example/alice/profile/claude#me";
const BOB = "https://pod.example/bob/profile/card#me";
const PULLER = "https://pod.example/of/profile/pull#me";
const CONFRONTER = "https://pod.example/conf/profile/card#me";

type Doc = { body: string; type: string; etag: string };
let store: Map<string, Doc>;
let log: string[];
let version: number;
let failPut: string | null;
let failDelete: string | null;

const isAcl = (url: string) => url.endsWith(".acl");
const rel = (url: string) => (url.startsWith(POD) ? url.slice(POD.length) : url);

function listing(folder: string): string {
  const children = [...store.keys()].filter((u) => u !== folder && u.startsWith(folder) && !isAcl(u) && !u.slice(folder.length).replace(/\/$/, "").includes("/"));
  return `@prefix ldp: <http://www.w3.org/ns/ldp#>.\n<> a ldp:Container${children.length ? `; ldp:contains ${children.map((c) => `<${c}>`).join(", ")}` : ""}.`;
}

async function server(input: string | URL, init: RequestInit = {}): Promise<Response> {
  const url = String(input);
  const method = init.method ?? "GET";
  const headers = new Headers(init.headers);
  const doc = store.get(url);
  const link = { Link: `<${url}.acl>; rel="acl"` };
  if (method === "PUT" || method === "POST") {
    if (failPut === url) return new Response(null, { status: 500 });
    if (headers.get("If-None-Match") === "*" && doc) return new Response(null, { status: 412 });
    if (headers.get("If-Match") && doc?.etag !== headers.get("If-Match")) return new Response(null, { status: 412 });
    const raw = init.body as { text?: () => Promise<string> } | string | undefined;
    const body = typeof raw === "object" && raw?.text ? await raw.text() : String(raw ?? "");
    log.push(`PUT ${rel(url)}${body === "" ? " (empty)" : ""}`);
    store.set(url, { body, type: headers.get("Content-Type") ?? "text/turtle", etag: `"e${++version}"` });
    return new Response(null, { status: 201 });
  }
  if (method === "DELETE") {
    if (failDelete === url) return new Response(null, { status: 500 });
    if (!doc) return new Response(null, { status: 404 });
    log.push(`DELETE ${rel(url)}`);
    store.delete(url);
    if (!isAcl(url)) store.delete(url + ".acl");
    return new Response(null, { status: 205 });
  }
  if (!doc) return new Response("", { status: 404, headers: link });
  const body = url.endsWith("/") ? listing(url) : doc.body;
  return new Response(method === "HEAD" ? null : body, {
    status: 200,
    headers: { ...link, ETag: doc.etag, "Content-Type": url.endsWith("/") ? "text/turtle" : doc.type },
  });
}
/** solid-client reads the response's URL, which a constructed Response lacks. */
async function served(url: string, init?: RequestInit): Promise<Response> {
  const res = await server(url, init);
  Object.defineProperty(res, "url", { value: String(url) });
  return res;
}
vi.mock("./auth", () => ({ authFetch: served }));

const { canMove, moveCollective, rewriteRoster, leftovers, finishMoveTail, dropForwardingNote } = await import("./relayout");
const { findRunCollective, loadCollective, forwardingTarget, parseCollectiveConfig } = await import("./collective");
const { parseRosterEntries } = await import("./admin");
const { forgetAclLocations, parseAcl } = await import("./acl");
const { forgetReads } = await import("./read");
const { GUIDE_README } = await import("./setup");

const aclFor = (target: string, folder: boolean, extra = "") => `@prefix acl: <http://www.w3.org/ns/auth/acl#>.
<#owner> a acl:Authorization; acl:agent <${OWNER}>; acl:accessTo <${target}>; ${folder ? `acl:default <${target}>;` : ""} acl:mode acl:Read, acl:Write, acl:Control.
${extra}`;
const pub = (target: string) => aclFor(target, false, `<#p> a acl:Authorization; acl:agentClass <http://xmlns.com/foaf/0.1/Agent>; acl:accessTo <${target}>; acl:mode acl:Read.`);

function put(url: string, body = "", type = "text/turtle"): void {
  store.set(url, { body, type, etag: `"s${++version}"` });
}

const MEMBERSHIP_ONLY = `@prefix sc: <https://w3id.org/solid-collective/vocab#>. @prefix foaf: <http://xmlns.com/foaf/0.1/>. @prefix ldp: <http://www.w3.org/ns/ldp#>.
<#openfab> a sc:Collective, foaf:Group; foaf:name "OpenFab"; sc:roster <membres.ttl>; ldp:inbox <inbox/>.`;
const SHARING = `@prefix sc: <https://w3id.org/solid-collective/vocab#>. @prefix foaf: <http://xmlns.com/foaf/0.1/>. @prefix ldp: <http://www.w3.org/ns/ldp#>. @prefix schema: <http://schema.org/>.
<#openfab> a sc:Collective, foaf:Group; foaf:name "OpenFab"; schema:slogan "Make it"; sc:roster <membres.ttl>; ldp:inbox <inbox/>;
  sc:feature sc:Sharing; sc:agent <${PULLER}>; sc:confronter <${CONFRONTER}>; sc:suggestedFolder "output2/openfab/";
  schema:url <https://app.example/?collective=https://pod.example/of/config.ttl>.`;

/** An old-layout pod: config.ttl, membres.ttl (Alice a member, Bob's nick kept from before), inbox/, principles/. */
function oldPod(config: string): void {
  put(POD);
  put(POD + ".acl", aclFor("./", true));
  put(POD + "config.ttl", config);
  put(POD + "config.ttl.acl", pub("config.ttl"));
  put(POD + "membres.ttl", `<config.ttl#openfab> <http://xmlns.com/foaf/0.1/member> <${ALICE}>.
<${ALICE}> <http://xmlns.com/foaf/0.1/nick> "alice".
<${BOB}> <http://xmlns.com/foaf/0.1/nick> "bob".`);
  put(POD + "membres.ttl.acl", aclFor("membres.ttl", false, `<#a> a acl:Authorization; acl:agent <${ALICE}>; acl:accessTo <membres.ttl>; acl:mode acl:Read.`));
  put(POD + "inbox/");
  put(POD + "inbox/.acl", aclFor("./", true, "<#i> a acl:Authorization; acl:agentClass acl:AuthenticatedAgent; acl:accessTo <./>; acl:default <./>; acl:mode acl:Append."));
  put(POD + "principles/");
  put(POD + "principles/.acl", aclFor("./", true));
  put(POD + "principles/charter.md", "# Charter\n", "text/markdown");
  put(POD + "depots/");
  put("https://pod.example/alice/profile/card", `<${ALICE}> <http://xmlns.com/foaf/0.1/name> "Alice"; <http://www.w3.org/ns/auth/acl#delegates> <${ALICE_AGENT}>.`);
}

const old = () => loadCollective(POD + "config.ttl");
const readersOn = (url: string) => parseAcl(store.get(url + ".acl")!.body, url + ".acl", url, OWNER).agents;

beforeEach(() => {
  version = 0;
  failPut = null;
  failDelete = null;
  log = [];
  store = new Map();
  forgetAclLocations();
  forgetReads();
});

describe("canMove", () => {
  it("offers the move to a collective found by its config.ttl, with empty depots/ or none", async () => {
    oldPod(MEMBERSHIP_ONLY);
    expect(await canMove(await old())).toEqual({ ok: true });
    store.delete(POD + "depots/");
    expect(await canMove(await old())).toEqual({ ok: true });
  });

  it("refuses a pod holding snapshots (HyperScope-like: depots/ with content)", async () => {
    oldPod(MEMBERSHIP_ONLY);
    put(POD + "depots/amina/");
    const check = await canMove(await old());
    expect(check.ok).toBe(false);
    expect(!check.ok && check.reason).toMatch(/depots\//);
    await expect(moveCollective(await old(), OWNER)).rejects.toThrow(/depots/);
    expect(log).toEqual([]);
  });

  it("refuses a collective already in its own folder, and a name the new IRI cannot keep", async () => {
    oldPod(MEMBERSHIP_ONLY);
    const c = await old();
    expect((await canMove({ ...c, layout: "collective" })).ok).toBe(false);
    expect((await canMove({ ...c, group: POD + "config.ttl#OpenFab" })).ok).toBe(false);
  });
});

describe("moveCollective", () => {
  it("writes in order: set-up with the roster, grants, collective.ttl, the note, then the old files", async () => {
    oldPod(MEMBERSHIP_ONLY);
    const { collective, kept } = await moveCollective(await old(), OWNER);
    expect(log).toEqual([
      // inbox/ already opens to anyone signed in: its rules are kept, nothing written.
      "PUT collective/ (empty)",
      "PUT collective/.acl",
      "PUT collective/README.md", // the move runs the set-up, so the new layout gets its README too
      "PUT collective/members.ttl",
      "PUT collective/guide/ (empty)",
      "PUT collective/guide/.acl",
      "PUT collective/guide/README.md",
      "PUT collective/.acl", // Alice
      "PUT collective/.acl", // her agent
      "PUT collective.ttl",
      "PUT collective.ttl.acl",
      "PUT config.ttl",
      "DELETE membres.ttl",
      "DELETE depots/",
      // principles/ is not set up without sharing: moved whole, its own rules first.
      "PUT collective/principles/ (empty)",
      "PUT collective/principles/.acl",
      "PUT collective/principles/charter.md",
      "DELETE principles/charter.md",
      "DELETE principles/",
    ]);
    expect(kept).toEqual([]);
    expect(collective).toMatchObject({ layout: "collective", group: POD + "collective.ttl#openfab", movedFrom: POD + "config.ttl#openfab", sharing: false });
    expect(store.has(POD + "membres.ttl.acl")).toBe(false);
    // The owner-only rules of principles/ went with it: members read collective/, not this.
    expect(readersOn(POD + "collective/principles/")).toEqual([]);
    expect(readersOn(POD + "collective/").map((a) => a.webId).sort()).toEqual([ALICE, ALICE_AGENT].sort());
  });

  it("rewrites every foaf:member to the new IRI and keeps every nick, a former member's too", async () => {
    oldPod(MEMBERSHIP_ONLY);
    await moveCollective(await old(), OWNER);
    const roster = POD + "collective/members.ttl";
    const { members, nicks } = parseRosterEntries(store.get(roster)!.body, roster, POD + "collective.ttl#openfab");
    expect(members).toEqual([{ webId: ALICE, nick: "alice" }]);
    expect(nicks.get(BOB)).toBe("bob");
    expect(rewriteRoster(store.get(roster)!.body, roster, "x", "y").some((q) => q.subject.value === POD + "config.ttl#openfab")).toBe(false);
  });

  it("leaves config.ttl as the forwarding note, public, and the pod found by collective.ttl", async () => {
    oldPod(MEMBERSHIP_ONLY);
    await moveCollective(await old(), OWNER);
    const note = store.get(POD + "config.ttl")!.body;
    expect(forwardingTarget(note, POD + "config.ttl", POD + "config.ttl#openfab")).toBe(POD + "collective.ttl#openfab");
    expect(store.get(POD + "config.ttl.acl")!.body).toContain("foaf/0.1/Agent");
    expect(await findRunCollective(POD)).toMatchObject({ configUrl: POD + "collective.ttl", movedFrom: POD + "config.ttl#openfab" });
  });

  it("carries sharing, the agent, the confronters and the suggested folder; the old guide replaces the set-up's README", async () => {
    oldPod(SHARING);
    put(POD + "guide/");
    put(POD + "guide/README.md", "# Our guide\n", "text/markdown");
    put(POD + "guide/faq.md", "# FAQ\n", "text/markdown");
    const { collective } = await moveCollective(await old(), OWNER);
    const ttl = store.get(POD + "collective.ttl")!.body;
    expect(parseCollectiveConfig(ttl, POD + "collective.ttl")).toMatchObject({ sharing: true, agent: PULLER, suggestedFolder: "output2/openfab/" });
    expect(ttl).toContain(CONFRONTER);
    expect(ttl).toContain("<http://schema.org/url> <https://app.example/?collective=https://pod.example/of/config.ttl>");
    expect(collective.sharing).toBe(true);
    expect(store.get(POD + "collective/guide/README.md")!.body).toBe("# Our guide\n");
    expect(store.has(POD + "collective/guide/faq.md")).toBe(true);
    expect(store.has(POD + "guide/")).toBe(false);
    // principles/ was set up: its charter moved in, under the table's rules.
    expect(store.has(POD + "collective/principles/charter.md")).toBe(true);
    expect(readersOn(POD + "collective/principles/").map((a) => a.webId)).toContain(ALICE);
    expect(GUIDE_README).not.toBe("# Our guide\n");
  });

  it("half-moved (stopped before the note): recognised, then finished by running it again", async () => {
    oldPod(MEMBERSHIP_ONLY);
    failPut = POD + "config.ttl";
    await expect(moveCollective(await old(), OWNER)).rejects.toThrow();
    await expect(findRunCollective(POD)).rejects.toMatchObject({ code: "half-moved", entry: POD + "collective.ttl", before: POD + "config.ttl" });

    failPut = null;
    log = [];
    forgetReads();
    const { collective } = await moveCollective(await loadCollective(POD + "config.ttl"), OWNER);
    expect(log).toEqual([
      "PUT config.ttl",
      "DELETE membres.ttl",
      "DELETE depots/",
      "PUT collective/principles/ (empty)",
      "PUT collective/principles/.acl",
      "PUT collective/principles/charter.md",
      "DELETE principles/charter.md",
      "DELETE principles/",
    ]);
    expect(collective.movedFrom).toBe(POD + "config.ttl#openfab");
    const roster = store.get(POD + "collective/members.ttl")!.body;
    expect(roster.match(/foaf\/0.1\/member/g)).toHaveLength(1);
  });

  it("refuses when a collective.ttl there describes another collective, before any write", async () => {
    oldPod(MEMBERSHIP_ONLY);
    put(POD + "collective.ttl", MEMBERSHIP_ONLY.replace("#openfab", "#other"));
    await expect(moveCollective(await old(), OWNER)).rejects.toThrow(/does not describe/);
    expect(log).toEqual([]);
  });

  it("stopped after the note: the moved collective lists what is left, and finishing clears it, then nothing", async () => {
    oldPod(MEMBERSHIP_ONLY);
    failDelete = POD + "membres.ttl";
    await expect(moveCollective(await old(), OWNER)).rejects.toThrow(/membres\.ttl/);
    failDelete = null;
    forgetReads();
    const run = (await findRunCollective(POD))!;
    expect(run).toMatchObject({ layout: "collective", movedFrom: POD + "config.ttl#openfab" });
    expect(await leftovers(run)).toEqual([POD + "membres.ttl", POD + "depots/", POD + "principles/"]);

    log = [];
    const lines: string[] = [];
    const { collective, kept } = await finishMoveTail(run, OWNER, (l) => lines.push(l));
    expect(log).toEqual([
      "DELETE membres.ttl", // its .acl goes with it here, as on CSS
      "DELETE depots/",
      "PUT collective/principles/ (empty)",
      "PUT collective/principles/.acl",
      "PUT collective/principles/charter.md",
      "DELETE principles/charter.md",
      "DELETE principles/",
    ]);
    expect(kept).toEqual([]);
    expect(lines[0]).toMatch(/old roster/);
    expect(collective.movedFrom).toBe(POD + "config.ttl#openfab");

    forgetReads();
    expect(await leftovers(run)).toEqual([]);
    log = [];
    await finishMoveTail(run, OWNER);
    expect(log).toEqual([]);
  });

  it("drops the forwarding note: read fresh, deleted with its ETag, and the collective then has no old address", async () => {
    oldPod(MEMBERSHIP_ONLY);
    await moveCollective(await old(), OWNER);
    forgetReads();
    const run = (await findRunCollective(POD))!;
    expect(run.movedFrom).toBe(POD + "config.ttl#openfab");
    log = [];
    await dropForwardingNote(run);
    expect(log).toEqual(["DELETE config.ttl"]); // its .acl goes with it here, as on CSS
    expect(store.has(POD + "config.ttl.acl")).toBe(false);
    forgetReads();
    const after = (await findRunCollective(POD))!;
    expect(after).toMatchObject({ layout: "collective", group: POD + "collective.ttl#openfab" });
    expect(after.movedFrom).toBeUndefined();
  });

  it("refuses to drop a config.ttl that is more than the note, deleting nothing", async () => {
    oldPod(MEMBERSHIP_ONLY);
    await moveCollective(await old(), OWNER);
    forgetReads();
    const run = (await findRunCollective(POD))!;
    put(POD + "config.ttl", MEMBERSHIP_ONLY);
    log = [];
    await expect(dropForwardingNote(run)).rejects.toThrow(/no longer only a note/);
    expect(log).toEqual([]);
    expect(store.has(POD + "config.ttl")).toBe(true);
  });

  it("does not fail when its .acl was already gone", async () => {
    oldPod(MEMBERSHIP_ONLY);
    await moveCollective(await old(), OWNER);
    forgetReads();
    const run = (await findRunCollective(POD))!;
    store.delete(POD + "config.ttl.acl");
    await expect(dropForwardingNote(run)).resolves.toBeUndefined();
    expect(store.has(POD + "config.ttl")).toBe(false);
  });

  it("finishes nothing on a collective that has not moved", async () => {
    oldPod(MEMBERSHIP_ONLY);
    expect(await leftovers(await old())).toEqual([]);
    await expect(finishMoveTail(await old(), OWNER)).rejects.toThrow(/not moved/);
  });
});
