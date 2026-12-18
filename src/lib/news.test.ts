import { describe, it, expect, vi, beforeEach } from "vitest";

const mockFetch = vi.fn();
vi.mock("./auth", () => ({ authFetch: (...args: unknown[]) => mockFetch(...args) }));

const { parseSources, unseen, markSeen, loadNews } = await import("./news");
const { forgetReads } = await import("./read");
type NewsItem = import("./news").NewsItem;

const BASE = "https://mom-team.pod.mapsofmaking.org/collective/snapshots/sources.ttl";
const NICOLAS = "https://pod.nicolasdb.eu/nicolas/profile/card#me";
const REAL = "@prefix sc: <https://w3id.org/solid-collective/vocab#>.\n@prefix hs: <https://pod.nicolasdb.eu/hyperscope/vocab#>.\n@prefix dcterms: <http://purl.org/dc/terms/>.\n@prefix as: <https://www.w3.org/ns/activitystreams#>.\n@prefix xsd: <http://www.w3.org/2001/XMLSchema#>.\n\n<#source-jason-pettiaux-b5528253> sc:source <https://jason-pettiaux.pod.mapsofmaking.org/shared/mom-team/>;\n    sc:member <https://jason-pettiaux.pod.mapsofmaking.org/profile/card#me>;\n    sc:announcement <../../inbox/8851578a-0e90-4ab7-9626-7d47bb4fa77e>, <../../inbox/c28a0609-3bc9-4b12-b779-24064713a11c>;\n    dcterms:created \"2026-12-16T15:18:30.247Z\"^^xsd:dateTime;\n    sc:status \"followed\";\n    dcterms:modified \"2026-12-16T15:18:30.247Z\"^^xsd:dateTime.\n<#announcements> sc:processed <../../inbox/8851578a-0e90-4ab7-9626-7d47bb4fa77e>, <../../inbox/c28a0609-3bc9-4b12-b779-24064713a11c>, <../../inbox/882e85f8-2622-4e9a-b764-60973874fdbb>, <../../inbox/b53862d4-4eb2-4096-a7db-ef533c036493>.\n<#source-nicolas-41427e24> sc:source <https://pod.nicolasdb.eu/nicolas/shared/mom-team/>;\n    sc:member <https://pod.nicolasdb.eu/nicolas/profile/card#me>;\n    sc:announcement <../../inbox/882e85f8-2622-4e9a-b764-60973874fdbb>, <../../inbox/b53862d4-4eb2-4096-a7db-ef533c036493>;\n    dcterms:created \"2026-12-16T15:18:30.295Z\"^^xsd:dateTime;\n    sc:status \"followed\";\n    dcterms:modified \"2026-12-16T15:18:30.295Z\"^^xsd:dateTime;\n    sc:element <#file-b22cb93fee39>, <#file-7adfe6d54291>, <#file-4586da6e94a5>.\n<#file-b22cb93fee39> sc:status \"pulled\";\n    dcterms:modified \"2026-12-18T14:22:27.704Z\"^^xsd:dateTime;\n    sc:file <https://pod.nicolasdb.eu/nicolas/shared/mom-team/script-video-1-maker.md>;\n    sc:lastSnapshot <nicolas/script-video-1-maker/2026-12-16T1518/>;\n    sc:lastKey \"modified=2026-12-18T14:20:32.720Z;size=28221;etag=\\\"1797603632720-text/markdown\\\"\";\n    sc:sha256 \"2eb3fed1f9d0cf998b526e1158732a05dee763186a4b016a20747c31bd04dcac\".\n<#file-7adfe6d54291> sc:status \"pulled\";\n    dcterms:modified \"2026-12-18T14:02:21.668Z\"^^xsd:dateTime;\n    sc:file <https://pod.nicolasdb.eu/nicolas/shared/mom-team/plan-mom-home-networks.md>;\n    sc:lastSnapshot <nicolas/plan-mom-home-networks/2026-12-18T1402/>;\n    sc:lastKey \"modified=2026-12-18T14:01:46.553Z;size=11989;etag=\\\"1797602506553-text/markdown\\\"\";\n    sc:sha256 \"304373468d8356ffa76f4d146e3fef0cafca66f833ee28e3dcc74946f571d6d6\".\n<#file-4586da6e94a5> sc:status \"pulled\";\n    dcterms:modified \"2026-12-18T14:17:26.297Z\"^^xsd:dateTime;\n    sc:file <https://pod.nicolasdb.eu/nicolas/shared/mom-team/script-video-2-gestion.md>;\n    sc:lastSnapshot <nicolas/script-video-2-gestion/2026-12-18T1417/>;\n    sc:lastKey \"modified=2026-12-18T14:15:31.883Z;size=22714;etag=\\\"1797603331883-text/markdown\\\"\";\n    sc:sha256 \"95110f0c3e48a674a786e6361861e8fa4524923e5d59508d2c7ca63a60526cd5\".\n";

describe("parseSources", () => {
  const items = parseSources(REAL, BASE);

  it("gives one item per element with a lastSnapshot, newest first", () => {
    expect(items.map((i) => i.title)).toEqual(["script-video-2-gestion.md", "plan-mom-home-networks.md", "script-video-1-maker.md"]);
  });

  it("takes the time from the snapshot folder, never from dcterms:modified", () => {
    const by = (t: string) => items.find((i) => i.title === t)!;
    expect(by("plan-mom-home-networks.md").when).toBe("2026-12-18T14:02:00.000Z");
    expect(by("script-video-1-maker.md").when).toBe("2026-12-16T15:18:00.000Z");
  });

  it("reads author, label, status, urls and id", () => {
    const plan = items.find((i) => i.title === "plan-mom-home-networks.md")!;
    expect(plan.author).toBe(NICOLAS);
    expect(plan.authorLabel).toBe("nicolas");
    expect(plan.kind).toBe("file");
    expect(plan.status).toBe("pulled");
    expect(plan.snapshotUrl).toBe(
      "https://mom-team.pod.mapsofmaking.org/collective/snapshots/nicolas/plan-mom-home-networks/2026-12-18T1402/plan-mom-home-networks.md"
    );
    expect(plan.id).toBe("https://mom-team.pod.mapsofmaking.org/collective/snapshots/nicolas/plan-mom-home-networks/2026-12-18T1402/");
    expect(plan.sourceUrl).toBe("https://pod.nicolasdb.eu/nicolas/shared/mom-team/plan-mom-home-networks.md");
  });

  it("reads the older hs: and French terms", () => {
    const old = `@prefix hs: <https://pod.nicolasdb.eu/hyperscope/vocab#>.
<#s> hs:source <https://x.example/a/>; hs:membre <https://x.example/me#me>; hs:element <#f>.
<#f> hs:statut "pulled"; hs:fichier <https://x.example/a/My%20note.md>; hs:dernierInstantane <ana/my-note/2026-01-02T0304/>.`;
    const [it1] = parseSources(old, BASE);
    expect(it1.author).toBe("https://x.example/me#me");
    expect(it1.when).toBe("2026-01-02T03:04:00.000Z");
    expect(it1.title).toBe("My note.md");
    expect(it1.snapshotUrl).toBe("https://mom-team.pod.mapsofmaking.org/collective/snapshots/ana/my-note/2026-01-02T0304/My%20note.md");
    expect(it1.authorLabel).toBe("ana");
  });

  it("skips an element without lastSnapshot and carries a removed status", () => {
    const ttl = `@prefix sc: <https://w3id.org/solid-collective/vocab#>.
<#s> sc:member <https://x.example/me#me>; sc:element <#a>, <#b>.
<#a> sc:status "pulled"; sc:file <https://x.example/a.md>.
<#b> sc:status "removed-at-source"; sc:file <https://x.example/b.md>; sc:lastSnapshot <n/b/2026-01-01T0000/>.`;
    const out = parseSources(ttl, BASE);
    expect(out).toHaveLength(1);
    expect(out[0].status).toBe("removed-at-source");
  });
});

const item = (id: string, when: string): NewsItem => ({
  id, kind: "file", title: id, author: null, authorLabel: "x", when, status: "pulled", snapshotUrl: id, sourceUrl: null,
});
const W = "https://me.example/profile/card#me";
const G = "https://c.example/config.ttl#c";
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();

describe("unseen / markSeen", () => {
  beforeEach(() => localStorage.clear());

  it("first use: items older than 7 days count as seen", () => {
    const items = [item("new", daysAgo(1)), item("old", daysAgo(10))];
    expect(unseen(items, W, G).map((i) => i.id)).toEqual(["new"]);
    const stored = JSON.parse(localStorage.getItem("backoffice:seen:" + W + " " + G)!);
    expect(stored.ids).toEqual(["old"]);
    expect(typeof stored.since).toBe("string");
  });

  it("markSeen then unseen is empty; a later item shows", () => {
    const items = [item("a", daysAgo(1)), item("b", daysAgo(2))];
    markSeen(["a", "b"], W, G);
    expect(unseen(items, W, G)).toEqual([]);
    expect(unseen([...items, item("c", daysAgo(0))], W, G).map((i) => i.id)).toEqual(["c"]);
  });

  it("keeps at most 500 ids, dropping the oldest", () => {
    markSeen(Array.from({ length: 600 }, (_, i) => "id" + i), W, G);
    const ids = JSON.parse(localStorage.getItem("backoffice:seen:" + W + " " + G)!).ids as string[];
    expect(ids).toHaveLength(500);
    expect(ids[0]).toBe("id100");
  });

  it("treats corrupt storage as first use", () => {
    localStorage.setItem("backoffice:seen:" + W + " " + G, "{nope");
    expect(unseen([item("old", daysAgo(9)), item("new", daysAgo(1))], W, G).map((i) => i.id)).toEqual(["new"]);
  });
});

describe("loadNews", () => {
  const collective = { configUrl: "https://mom-team.pod.mapsofmaking.org/collective/config.ttl", layout: "root" as const };
  const SNAP = "https://mom-team.pod.mapsofmaking.org/collective/snapshots/";
  const listing = `@prefix ldp: <http://www.w3.org/ns/ldp#>. @prefix dct: <http://purl.org/dc/terms/>.
<${SNAP}pad/> ldp:contains <${SNAP}pad/notes.md>, <${SNAP}pad/x.txt>.
<${SNAP}pad/notes.md> dct:modified "2026-12-17T10:00:00.000Z"^^<http://www.w3.org/2001/XMLSchema#dateTime>.`;
  const route = (sources: number, pad: number) =>
    mockFetch.mockImplementation(async (url: string) => {
      const status = url.endsWith("sources.ttl") ? sources : pad;
      if (status !== 200) return new Response("", { status });
      return new Response(url.endsWith("sources.ttl") ? REAL : listing, { status: 200 });
    });
  beforeEach(() => {
    mockFetch.mockReset();
    forgetReads();
  });

  it("merges files and pads, newest first", async () => {
    route(200, 200);
    const news = await loadNews(collective);
    expect(news.unreadable).toBeNull();
    expect(news.items.map((i) => i.title)).toEqual(["script-video-2-gestion.md", "plan-mom-home-networks.md", "notes", "script-video-1-maker.md"]);
    const pad = news.items.find((i) => i.kind === "pad")!;
    expect(pad.id).toBe(SNAP + "pad/notes.md#2026-12-17T10:00:00.000Z");
    expect(pad.status).toBe("saved");
  });

  it("maps statuses", async () => {
    route(404, 200);
    expect((await loadNews(collective)).items.map((i) => i.title)).toEqual(["notes"]);
    route(404, 404);
    expect(await loadNews(collective)).toEqual({ items: [], unreadable: "absent" });
    route(403, 404);
    expect((await loadNews(collective)).unreadable).toBe("forbidden");
    route(500, 404);
    const e = await loadNews(collective);
    expect(e.unreadable).toBe("error");
    expect(e.detail).toBeTruthy();
    mockFetch.mockRejectedValue(new Error("offline"));
    expect((await loadNews(collective)).unreadable).toBe("error");
  });
});
