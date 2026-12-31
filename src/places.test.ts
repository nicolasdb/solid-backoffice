import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * Pods against a pod held in memory: the real files.ts, acl.ts and read.ts
 * run, only authFetch answers from `pod` below. What is pinned: the list
 * never waits, reads no rules until asked, memory draws first, nothing is
 * redrawn under someone typing, what a file holds is shown safely, and each
 * level of the iceberg opens only when asked (··· menu, then the drawer).
 */
const POD = "https://pod.example/amina/";
const WEBID = POD + "profile/card#me";
const AGENT = "https://pod.example/hs/agent#me";

type Doc = { status?: number; body?: string | ArrayBuffer; type?: string; etag?: string; length?: number };
let pod: Record<string, Doc> = {};
/** URLs whose answers wait until `release()`. */
let held: ((url: string) => boolean) | null = null;
let waiting: (() => void)[] = [];
const release = () => {
  held = null;
  waiting.splice(0).forEach((go) => go());
};
const requests: string[] = [];
/** What the chips offer: HyperScope, with a member who left. */
const NEIL = "https://pod.example/neil/profile/card#me";
const INES = "https://pod.example/ines/profile/card#me";
const HS = { name: "HyperScope", agent: AGENT, members: [{ webId: INES, label: "Inès" }], left: [{ webId: NEIL, label: "neil" }] };
let groups: { name: string; agent: string; members: { webId: string; label: string }[]; left: { webId: string; label: string }[] }[] = [];

/** Writes the pod received, in order, with their conditions. */
const writes: { method: string; url: string; ifMatch?: string; ifNoneMatch?: string; body?: string }[] = [];
let version = 0;

async function answer(url: string, init: RequestInit = {}): Promise<Response> {
  const method = init.method ?? "GET";
  requests.push(`${method} ${url}`);
  if (held?.(url)) await new Promise<void>((go) => waiting.push(go));
  const doc = pod[url];
  const sent = (init.headers ?? {}) as Record<string, string>;
  if (method === "PUT" || method === "DELETE") {
    writes.push({ method, url, ifMatch: sent["If-Match"], ifNoneMatch: sent["If-None-Match"], body: init.body as string | undefined });
    const exists = doc && !doc.status;
    if (sent["If-Match"] && (!exists || doc.etag !== sent["If-Match"])) return new Response(null, { status: 412 });
    if (sent["If-None-Match"] === "*" && exists) return new Response(null, { status: 412 });
    if (method === "DELETE") delete pod[url];
    else {
      const raw = init.body as { text?: () => Promise<string> } | string | undefined;
      const body = typeof raw === "object" && raw?.text ? await raw.text() : String(raw ?? "");
      pod[url] = { body, type: sent["Content-Type"], etag: `"w${++version}"` };
    }
    return new Response(null, { status: method === "DELETE" ? 205 : 201 });
  }
  const headers: Record<string, string> = { Link: `<${url}.acl>; rel="acl"${url === POD ? ', <http://www.w3.org/ns/pim/space#Storage>; rel="type"' : ""}` };
  if (!doc || doc.status === 404) return new Response(null, { status: 404, headers });
  if (doc.status && doc.status >= 400) return new Response(null, { status: doc.status, headers });
  if (doc.etag) headers.ETag = doc.etag;
  headers["Content-Type"] = doc.type ?? "text/turtle";
  if (doc.length !== undefined) headers["Content-Length"] = String(doc.length);
  const match = (init.headers as Record<string, string> | undefined)?.["If-None-Match"];
  if (match && match === doc.etag) return new Response(null, { status: 304, headers });
  const response = new Response(method === "HEAD" ? null : (doc.body ?? ""), { status: 200, headers });
  // Bytes as a Blob of this window's realm: undici's would hand JSZip a foreign ArrayBuffer.
  if (doc.body instanceof ArrayBuffer) response.blob = async () => new Blob([doc.body as ArrayBuffer], { type: headers["Content-Type"] });
  return response;
}
vi.mock("./lib/auth", () => ({ authFetch: (url: string, init?: RequestInit) => answer(url, init) }));

const { docx } = await import("./lib/docx.fixture");
const { mountPlaces, showPlaces, forgetPlaces, hasUnsaved, isSending, whoCanRead, when, sortItems } = await import("./places");
const { forgetReads } = await import("./lib/read");

const acl = (target: string, folder: boolean, extra = "") => `@prefix acl: <http://www.w3.org/ns/auth/acl#>.
<#owner> a acl:Authorization; acl:agent <${WEBID}>; acl:accessTo <${target}>; ${folder ? `acl:default <${target}>;` : ""} acl:mode acl:Read, acl:Write, acl:Control.
${extra}`;
const listing = (names: string[]) =>
  `@prefix ldp: <http://www.w3.org/ns/ldp#>. @prefix dc: <http://purl.org/dc/terms/>.
${names.map((n) => `<${n}> a ldp:Resource; dc:modified "2026-09-25T10:00:00Z".`).join("\n")}
${names.length ? `<> ldp:contains ${names.map((n) => `<${n}>`).join(", ")}.` : ""}`;

function standardPod(): Record<string, Doc> {
  return {
    [POD]: { body: listing(["projects/", "README"]), etag: '"root1"' },
    [POD + ".acl"]: { body: acl("./", true), etag: '"racl"' },
    [POD + "projects/"]: { body: listing(["drafts/", "readme.md", "data.json", "logo.png", "public.md", "report.pdf", "notes.zip", "film.mp4"]), etag: '"p1"' },
    [POD + "projects/drafts/"]: { body: listing([]), etag: '"d1"' },
    [POD + "projects/drafts/.acl"]: {
      body: acl("./", true, `<#g> a acl:Authorization; acl:agent <${AGENT}>; acl:accessTo <./>; acl:default <./>; acl:mode acl:Read.`),
      etag: '"dacl"',
    },
    [POD + "projects/readme.md"]: { body: "# Projects\n\n<script>alert(1)</script>[x](javascript:alert(2))", type: "text/markdown", etag: '"m"' },
    [POD + "projects/data.json"]: { body: '{"a":1}', type: "application/json", etag: '"j"' },
    [POD + "projects/logo.png"]: { body: "png", type: "image/png", etag: '"i"' },
    [POD + "projects/report.pdf"]: { body: "%PDF", type: "application/pdf", etag: '"pdf"' },
    [POD + "projects/notes.zip"]: { body: "PK", type: "application/zip", etag: '"zip"', length: 2 },
    [POD + "projects/film.mp4"]: { body: "mp4", type: "video/mp4", etag: '"mp4"', length: 90 * 1024 * 1024 },
    [POD + "projects/public.md"]: { body: "# Public", type: "text/markdown", etag: '"pub"' },
    [POD + "projects/public.md.acl"]: {
      body: acl("public.md", false, `<#p> a acl:Authorization; acl:agentClass <http://xmlns.com/foaf/0.1/Agent>; acl:accessTo <public.md>; acl:mode acl:Read.`),
      etag: '"pacl"',
    },
  };
}

const settle = () => new Promise((r) => setTimeout(r, 0));
let app: HTMLElement;

async function open(path: string): Promise<void> {
  window.history.replaceState(null, "", `/#/p/${path}`);
  await showPlaces({ name: "places", path });
}

function row(name: string): HTMLElement {
  return [...app.querySelectorAll<HTMLElement>("tr[data-url]")].find((r) => r.querySelector(".item-name")!.textContent!.trim() === name)!;
}

beforeEach(() => {
  localStorage.clear();
  pod = standardPod();
  held = null;
  waiting = [];
  requests.length = 0;
  writes.length = 0;
  groups = [];
  forgetPlaces();
  forgetReads();
  app = document.createElement("div");
  document.body.replaceChildren(app);
  // Uploads go through authFetch here: the XHR with progress is upload.test.ts's.
  vi.stubGlobal("XMLHttpRequest", undefined);
  URL.createObjectURL = vi.fn(() => "blob:fake");
  URL.revokeObjectURL = vi.fn();
});

/** The mount's first reading, to wait on. */
let reading: Promise<void> = Promise.resolve();

async function mount(path = ""): Promise<void> {
  window.history.replaceState(null, "", `/#/p/${path}`);
  reading = mountPlaces(app, { name: "places", path }, { webId: WEBID, podUrl: POD, names: new Map([[AGENT, "HyperScope's agent"]]), me: "Amina", loadGroups: async () => groups });
  await settle();
}

function names(): string[] {
  return [...app.querySelectorAll("tr[data-url] .item-name")].map((c) => c.textContent!.trim());
}

/** The names on the open menu's access chips. */
function chips(): string[] {
  return [...app.querySelectorAll(".item-menu .access-chip")].map((c) => c.firstChild!.textContent!.trim());
}

function menuFor(url: string): void {
  app.querySelector<HTMLButtonElement>(`[data-menu="${url}"]`)!.click();
}

describe("C1 — a folder of your pod", () => {
  it("shows the list at once, then each folder's count as it is read", async () => {
    held = (url) => url === POD + "projects/drafts/";
    await mount("projects/");
    await settle();
    expect(row("readme.md")).toBeTruthy();
    expect(row("drafts/").querySelector("[data-count]")!.textContent).toBe("…");
    release();
    await reading;
    expect(row("drafts/").querySelector("[data-count]")!.textContent).toBe("0 items");
    expect(app.querySelector("thead")!.textContent).toMatch(/Name[\s\S]*Size[\s\S]*Last modified/);
  });

  it("reads no rules to draw the list", async () => {
    await mount("projects/");
    await reading;
    expect(requests.filter((r) => r.includes(".acl") || r.startsWith("HEAD"))).toEqual([]);
    expect(app.querySelector(".item-menu, .drawer")).toBeNull();
  });

  it("draws a folder seen before at once, and revalidates", async () => {
    await mount("projects/");
    await reading;
    await open("");
    requests.length = 0;
    held = () => true;
    const back = open("projects/");
    await settle();
    expect(row("readme.md")).toBeTruthy(); // from memory, while the pod is asked
    release();
    await back;
    expect(requests).toContain(`GET ${POD}projects/`);
  });

  it("never redraws under someone using a field", async () => {
    await mount("projects/");
    await reading;
    pod[POD + "projects/"] = { body: listing(["newer.md"]), etag: '"p3"' };
    held = (url) => url === POD + "projects/";
    const read = showPlaces({ name: "places", path: "projects/" }, false);
    await settle();
    app.querySelector<HTMLSelectElement>("#place-picker")!.focus(); // drawn from memory; now in use
    release();
    await read;
    expect(row("newer.md")).toBeUndefined();
    expect(row("readme.md")).toBeTruthy();

    (document.activeElement as HTMLElement).blur();
    await showPlaces({ name: "places", path: "projects/" }, false);
    expect(row("newer.md")).toBeTruthy();
  });

  it("says a folder cannot be read, with a way to try again", async () => {
    pod[POD + "projects/"] = { status: 403 };
    await mount("projects/");
    await reading;
    expect(app.querySelector('[role="alert"]')!.textContent).toMatch(/403/);
    expect(app.querySelector("#places-retry")).toBeTruthy();
  });

  it("opens an item's menu only when asked: who can access it in words, then Escape gives focus back", async () => {
    await mount("projects/");
    await reading;
    menuFor(POD + "projects/drafts/");
    expect(document.activeElement!.id).toBe("menu-title");
    await until(() => app.querySelector("#change-access:not([disabled])"));
    const menu = app.querySelector<HTMLElement>(".item-menu")!;
    expect(chips()).toEqual(["You", "HyperScope's agent"]);
    expect(menu.querySelector(".access-chip:nth-child(2)")!.getAttribute("title")).toBe("HyperScope's agent can read");
    expect(menu.querySelector(".menu-sec .label-mono")!.getAttribute("title")).toMatch(/^Its own rules\./);
    // The actions come before who can access it: reading the rules never moves them.
    expect(menu.querySelector("[data-change=rename]")!.compareDocumentPosition(menu.querySelector(".access-chips")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(menu.querySelector(".is-apart [data-change=delete]")).toBeTruthy(); // set apart
    // One link, between the actions and who can access it: the item's own address.
    const links = menu.querySelectorAll<HTMLElement>("[data-copy]");
    expect(links).toHaveLength(1);
    expect(links[0].dataset.copy).toBe(POD + "projects/drafts/");
    expect(links[0].textContent!.trim()).toBe("Copy link"); // its whole accessible name
    expect(links[0].compareDocumentPosition(menu.querySelector(".access-chips")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    menu.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(app.querySelector(".item-menu")).toBeNull();
    expect(document.activeElement!.getAttribute("data-menu")).toBe(POD + "projects/drafts/");
  });

  it("copies a file's own address, from the list and from the file opened", async () => {
    let copied = "";
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async (t: string) => void (copied = t) }, configurable: true });
    const file = POD + "projects/readme.md";
    for (const path of ["projects/", "projects/readme.md"]) {
      copied = "";
      await mount(path);
      await reading;
      menuFor(file);
      app.querySelector<HTMLButtonElement>(".menu-copy [data-copy]")!.click();
      await settle();
      expect(copied).toBe(file);
      expect(app.querySelector("#asked p")!.textContent).toMatch(/^Link copied\. /);
    }
  });

  it("names an agent by its own foaf:name, and by its document when it has none", async () => {
    const claude = POD + "profile/claude#me";
    const bare = POD + "profile/bot-2#me";
    pod[POD + "profile/claude"] = { body: `<#me> <http://xmlns.com/foaf/0.1/name> "Claude".`, etag: '"c"' };
    pod[POD + "profile/bot-2"] = { body: `<#me> a <http://xmlns.com/foaf/0.1/Person>.`, etag: '"b"' };
    pod[POD + "projects/drafts/.acl"] = {
      body: acl("./", true, `<#c> a acl:Authorization; acl:agent <${claude}>, <${bare}>; acl:accessTo <./>; acl:default <./>; acl:mode acl:Read, acl:Write.`),
      etag: '"dacl2"',
    };
    await mount("projects/");
    await reading;
    menuFor(POD + "projects/drafts/");
    await until(() => app.querySelector("#change-access:not([disabled])"));
    expect(chips()).toEqual(["You", "Claude", "bot-2"]);
  });

  it("says an item follows its folder, and names your pod by its last part", async () => {
    await mount("projects/");
    await reading;
    menuFor(POD + "projects/readme.md");
    await until(() => app.querySelector("#change-access:not([disabled])"));
    expect(chips()).toEqual(["You"]);
    expect(app.querySelector(".item-menu .label-mono")!.getAttribute("title")).toBe("Same as My pod.");
    expect(app.querySelector(".places-side")!.textContent).toContain("…/amina/");
  });
});

describe("C1 — columns", () => {
  it("sorts by a column, folders first, and turns the order around on a second click", async () => {
    pod[POD + "projects/"] = {
      body: `@prefix ldp: <http://www.w3.org/ns/ldp#>. @prefix dc: <http://purl.org/dc/terms/>.
<b.md> a ldp:Resource; dc:modified "2026-09-20T10:00:00Z".
<a.md> a ldp:Resource; dc:modified "2026-09-25T10:00:00Z".
<z/> a ldp:Container; dc:modified "2026-09-01T10:00:00Z".
<> ldp:contains <b.md>, <a.md>, <z/>.`,
      etag: '"s"',
    };
    pod[POD + "projects/z/"] = { body: listing([]), etag: '"z"' };
    await mount("projects/");
    await reading;
    expect(names()).toEqual(["z/", "a.md", "b.md"]); // newest change first
    app.querySelector<HTMLButtonElement>('[data-sort="name"]')!.click();
    expect(names()).toEqual(["z/", "a.md", "b.md"]);
    app.querySelector<HTMLButtonElement>('[data-sort="name"]')!.click();
    expect(names()).toEqual(["z/", "b.md", "a.md"]);
    expect(app.querySelector('th[aria-sort="descending"]')!.textContent).toContain("Name");
    expect(document.activeElement!.getAttribute("data-sort")).toBe("name");
  });

  it("hides, shows and reorders columns, kept in this browser only", async () => {
    await mount("projects/");
    await reading;
    app.querySelector<HTMLButtonElement>("#columns")!.click();
    choose('[data-col="size"]', undefined, false);
    choose('[data-col="type"]');
    app.querySelector<HTMLButtonElement>('[data-col-up="type"]')!.click(); // before Last modified
    const heads = [...app.querySelectorAll("thead th")].map((th) => th.textContent!.replace(/[↑↓▾]/g, "").trim());
    expect(heads).toEqual(["Name", "Type", "Last modified", "Columns"]);
    expect(row("readme.md").textContent).toContain("Markdown");
    expect(JSON.parse(localStorage.getItem("backoffice.pods.columns")!).hidden).toContain("size");
    expect(writes).toHaveLength(0);
  });

  it("reads who can access each row only when that column is shown, one walk for the folder", async () => {
    await mount("projects/");
    await reading;
    app.querySelector<HTMLButtonElement>("#columns")!.click();
    choose('[data-col="access"]');
    await until(() => row("public.md").querySelector("[data-rules]")!.textContent === "Anyone");
    await until(() => row("readme.md").querySelector("[data-rules]")!.textContent === "Only you");
    expect(row("drafts/").querySelector("[data-rules]")!.textContent).toBe("You · HyperScope's agent");
    expect(requests.filter((r) => r === `HEAD ${POD}`).length).toBe(1);
  });

  it("sorts folders by how many items they hold", () => {
    const item = (name: string, isFolder: boolean, size: number | null) => ({ url: POD + name, name, isFolder, modified: null, size, type: null });
    const counts: Record<string, number> = { [POD + "big/"]: 9, [POD + "small/"]: 1 };
    const sorted = sortItems(
      [item("small/", true, null), item("a.txt", false, 5), item("big/", true, null), item("b.txt", false, 50)],
      { key: "size", dir: "desc" },
      (u) => counts[u] ?? null
    );
    expect(sorted.map((i) => i.name)).toEqual(["big/", "small/", "b.txt", "a.txt"]);
  });
});

describe("C1 — a file opens in Preview", () => {
  it("renders Markdown without what could run", async () => {
    await mount("projects/readme.md");
    await reading;
    const preview = app.querySelector(".preview")!;
    expect(preview.querySelector("h1")!.textContent).toBe("Projects");
    expect(preview.innerHTML).not.toMatch(/<script|href="javascript:/);
  });

  it("pretty-prints JSON, shows images, and offers the rest as a download", async () => {
    await mount("projects/data.json");
    await reading;
    expect(app.querySelector("pre.preview")!.textContent).toBe('{\n  "a": 1\n}');

    await open("projects/logo.png");
    expect(app.querySelector<HTMLImageElement>(".preview img")!.src).toBe("blob:fake");

    await open("projects/report.pdf");
    expect(app.querySelector<HTMLIFrameElement>("iframe.preview.pdf")!.src).toBe("blob:fake");

    await open("projects/notes.zip");
    expect(app.querySelector(".preview")!.textContent).toMatch(/No preview for application\/zip/);
    vi.mocked(URL.createObjectURL).mockClear();
    app.querySelector<HTMLButtonElement>("#download")!.click();
    await until(() => vi.mocked(URL.createObjectURL).mock.calls.length > 0);
    expect(requests.filter((r) => r === `GET ${POD}projects/notes.zip`)).toHaveLength(2); // opened without its bytes, read whole to save
  });

  it("holds back a large video until asked, and plays a public one from its address", async () => {
    await mount("projects/film.mp4");
    await until(() => app.querySelector(".preview"));
    expect(app.querySelector(".preview")!.textContent).toMatch(/90\.0 MB: too large to show without asking/);
    expect(app.querySelector("video")).toBeNull();

    const publicHead = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 200 }));
    app.querySelector<HTMLButtonElement>("#show-anyway")!.click();
    await until(() => app.querySelector("video"));
    expect(app.querySelector("video")!.getAttribute("src")).toBe(POD + "projects/film.mp4");
    expect(publicHead.mock.calls[0][1]).toMatchObject({ method: "HEAD", credentials: "omit" });
    publicHead.mockRestore();
  });

  it("says when this browser cannot play a video, rather than \"corrupt\"", async () => {
    pod[POD + "projects/film.mp4"].length = 3;
    await mount("projects/film.mp4");
    await until(() => app.querySelector("video"));
    app.querySelector("video")!.dispatchEvent(new Event("error"));
    expect(app.querySelector(".preview")!.textContent).toMatch(/This browser cannot play film\.mp4\.[\s\S]*Download it, or open it in another browser/);
  });

  it("opens full width, its access in its ··· menu", async () => {
    await mount("projects/public.md");
    await reading;
    expect(app.querySelector(".places-side")).toBeNull();
    expect(app.querySelector(".places-grid")!.classList.contains("is-wide")).toBe(true);
    menuFor(POD + "projects/public.md");
    await until(() => app.querySelector("#change-access:not([disabled])"));
    expect(chips()).toEqual(["You", "Anyone with the link"]);
  });
});

describe("I — Word files", () => {
  const WORD = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

  it("shows a Word file as a page, and copies it to Markdown beside it", async () => {
    pod[POD + "projects/"] = { body: listing(["rapport.docx"]), etag: '"p2"' };
    pod[POD + "projects/rapport.docx"] = { body: await docx(), type: WORD, etag: '"w"' };
    await mount("projects/rapport.docx");
    await until(() => app.querySelector(".preview.word:not([aria-busy]) h1"));
    expect(app.querySelector(".pill")!.textContent).toBe("Word");
    expect(app.querySelector(".preview.word h1")!.textContent).toBe("Rapport 2026");
    expect(app.querySelector(".preview.word")!.innerHTML).not.toContain("javascript:");

    app.querySelector<HTMLButtonElement>("#word-copy")!.click();
    await until(() => location.hash === "#/p/projects/rapport.md");
    expect(writes.map((w) => [w.url, w.ifNoneMatch])).toEqual([
      [POD + "projects/rapport-images/image1.png", "*"],
      [POD + "projects/rapport.md", "*"],
    ]);
    expect(pod[POD + "projects/rapport.docx"].etag).toBe('"w"'); // the original, untouched
  });

  it("says where a copy came from, and shows the images beside it", async () => {
    pod[POD + "projects/rapport.md"] = {
      body: "---\nsource: rapport.docx\nconverted: 2026-10-17\nconverter: mammoth\n---\n\n![A map](rapport-images/image1.png)",
      type: "text/markdown",
      etag: '"c"',
    };
    pod[POD + "projects/rapport-images/image1.png"] = { body: "png", type: "image/png" };
    await mount("projects/rapport.md");
    await until(() => app.querySelector(".preview img[src]"));
    expect(app.querySelector(".converted-from")!.textContent).toMatch(/^Converted from rapport\.docx on 17 Oct 2026\./);
    expect(app.querySelector(".preview img")!.getAttribute("src")).toBe("blob:fake");
    expect(requests).toContain(`GET ${POD}projects/rapport-images/image1.png`);
  });

  it("asks at upload: keep the Word file, keep it and copy, or only the copy", async () => {
    await mount("projects/");
    await reading;
    const input = app.querySelector<HTMLInputElement>("#upload-input")!;
    const word = new File([await docx()], "rapport.docx", { type: WORD });
    Object.defineProperty(input, "files", { value: [word, new File(["x"], "new.txt", { type: "text/plain" })] });
    input.dispatchEvent(new Event("change"));
    await until(() => app.querySelector("#word-choice"));
    expect(writes).toEqual([]); // nothing sent before the choice
    expect(app.querySelector<HTMLInputElement>('#word-choice input[value="keep"]')!.checked).toBe(true);

    app.querySelector<HTMLInputElement>('#word-choice input[value="markdown"]')!.checked = true;
    app.querySelector<HTMLFormElement>("#word-choice")!.dispatchEvent(new Event("submit", { cancelable: true }));
    await until(() => document.querySelector(".toast"));
    expect(writes.map((w) => w.url)).toEqual([POD + "projects/rapport-images/image1.png", POD + "projects/rapport.md", POD + "projects/new.txt"]);
    expect(document.querySelector(".toast")!.textContent).toMatch(/2 files uploaded\. 1 Markdown copy made/);
  });
});

describe("C1 — words", () => {
  const names = new Map([[AGENT, "HyperScope's agent"]]);
  const none = { agents: [], public: [], authenticated: [] };
  it("says who can read in a few words", () => {
    expect(whoCanRead(none, names)).toBe("Only you");
    expect(whoCanRead({ ...none, public: ["read"] }, names)).toBe("Anyone");
    expect(whoCanRead({ ...none, authenticated: ["append"] }, names)).toBe("You · anyone signed in can leave a message");
    expect(whoCanRead({ ...none, agents: [{ webId: AGENT, modes: ["read"] }, { webId: "https://x.example/me", modes: ["read"] }] }, names)).toBe("You · 2 people");
  });

  it("dates like a person would", () => {
    const now = new Date("2026-09-26T12:00:00");
    expect(when(new Date("2026-09-26T09:05:00"), now)).toBe("Today, 09:05");
    expect(when(new Date("2026-09-25T18:40:00"), now)).toBe("Yesterday, 18:40");
    expect(when(new Date("2026-09-01T10:00:00"), now)).toBe("1 Sept 2026");
  });
});

/** Waits until `check` holds: the panel reads its rules after the list is drawn. */
async function until(check: () => unknown): Promise<void> {
  for (let i = 0; i < 50 && !check(); i++) await settle();
  expect(check()).toBeTruthy();
}

/** The drawer for `item` (or the folder itself): ··· first, then "Change who can access it". */
async function panelFor(folder: string, item?: string): Promise<HTMLElement> {
  await mount(folder);
  await reading;
  menuFor(POD + (item ?? folder));
  await until(() => app.querySelector("#change-access:not([disabled])"));
  app.querySelector<HTMLButtonElement>("#change-access")!.click();
  await until(() => app.querySelector("#access fieldset"));
  return app.querySelector<HTMLElement>(".drawer")!;
}

function choose(selector: string, value?: string, checked = true): void {
  const el = app.querySelector<HTMLInputElement | HTMLSelectElement>(selector)!;
  if (value !== undefined) el.value = value;
  else (el as HTMLInputElement).checked = checked;
  el.dispatchEvent(new Event("change"));
}

async function save(): Promise<void> {
  app.querySelector<HTMLFormElement>("#access")!.requestSubmit();
  await until(() => writes.length || app.querySelector("#access .error"));
  await settle();
}

describe("C2 — who can access it: one panel for folders and files", () => {
  it("shows a folder's named people and saves Can edit as Read + Append + Write, never Control", async () => {
    await panelFor("projects/drafts/");
    const radio = app.querySelector<HTMLInputElement>('input[value="people"]')!;
    expect(radio.checked).toBe(true);
    expect(app.querySelector(".person")!.textContent).toContain("HyperScope's agent");
    expect(app.querySelector<HTMLButtonElement>("#access-save")!.disabled).toBe(true);

    choose(`select[data-person="${AGENT}"]`, "edit");
    await save();
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ method: "PUT", url: POD + "projects/drafts/.acl", ifMatch: '"dacl"' });
    expect(writes[0].body).toMatch(new RegExp(`acl:agent <${AGENT}>;[\\s\\S]*?acl:mode acl:Read, acl:Append, acl:Write\\.`));
    expect(writes[0].body!.match(/acl:Control/g)).toHaveLength(1); // the owner's, only
  });

  it("Only me removes every named person", async () => {
    await panelFor("projects/drafts/");
    choose('input[value="me"]');
    await save();
    expect(writes[0].body).not.toContain(AGENT);
  });

  it("gives an item that follows its folder rules of its own, starting from them", async () => {
    await panelFor("projects/", "projects/readme.md");
    expect(app.querySelector<HTMLInputElement>('input[value="inherit"]')!.checked).toBe(true);
    expect(app.querySelector(".inherit-card")!.textContent).toMatch(/Same as My pod: only you\./);
    choose('input[value="link"]');
    expect(app.querySelector("#access")!.textContent).toMatch(/stops following My pod/);
    await save();
    expect(writes[0]).toMatchObject({ method: "PUT", url: POD + "projects/readme.md.acl", ifNoneMatch: "*" });
    expect(writes[0].body).toContain("acl:agentClass foaf:Agent");
    expect(writes[0].body).toContain("acl:accessTo <./readme.md>");
  });

  it("fills in one member's WebID from a chip, never the collective", async () => {
    groups = [HS];
    await panelFor("projects/drafts/");
    await until(() => app.querySelector(`[data-add="${INES}"]`));
    app.querySelector<HTMLButtonElement>(`[data-add="${INES}"]`)!.click();
    expect(app.querySelector(`select[data-person="${INES}"]`)).toBeTruthy();
    await save();
    expect(writes[0].body).toContain(`acl:agent <${INES}>`);
    expect(writes[0].body).not.toMatch(/agentGroup|config\.ttl/);
  });

  it("flags someone who left the collective but still has access", async () => {
    groups = [HS];
    pod[POD + "projects/drafts/.acl"].body += `\n<#n> a acl:Authorization; acl:agent <${NEIL}>; acl:accessTo <./>; acl:default <./>; acl:mode acl:Read.`;
    await panelFor("projects/drafts/");
    await until(() => app.querySelector(".person .is-warn"));
    expect(app.querySelector(".person .is-warn")!.textContent).toBe("Left HyperScope. Still has access until removed.");
  });

  it("refuses a WebID that is not one, and yourself", async () => {
    await panelFor("projects/drafts/");
    const add = (value: string) => {
      app.querySelector<HTMLInputElement>("#add-webid")!.value = value;
      app.querySelector<HTMLButtonElement>("#add-person")!.click();
      return app.querySelector("#access .error")?.textContent ?? "";
    };
    expect(add("not a webid")).toMatch(/not a WebID/);
    expect(add(WEBID)).toMatch(/That is you/);
    expect(writes).toHaveLength(0);
  });

  const typeWebId = (value: string, how: "Add" | "Enter" = "Add") => {
    const input = app.querySelector<HTMLInputElement>("#add-webid")!;
    input.value = value;
    if (how === "Add") app.querySelector<HTMLButtonElement>("#add-person")!.click();
    else input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    return app.querySelector("#access .error")?.textContent ?? "";
  };
  const named = () => [...app.querySelectorAll<HTMLElement>("select[data-person]")].map((s) => s.dataset.person);

  it.each(["Add", "Enter"] as const)("takes a WebID typed without https:// as https, with %s", async (how) => {
    await panelFor("projects/drafts/");
    expect(typeWebId(" pod.example/ines/profile/card#me ", how)).toBe("");
    expect(typeWebId("localhost.example:3000/x#me", how)).toBe("");
    expect(typeWebId("ines.example#me", how)).toBe("");
    expect(typeWebId("pod.example/ines/", how)).toBe(""); // as typed: no profile/card#me guessed
    const added = [INES, "https://localhost.example:3000/x#me", "https://ines.example#me", "https://pod.example/ines/"];
    expect(named()).toEqual([AGENT, ...added]);
    // The checks see the completed address: already listed, and yourself.
    typeWebId("pod.example/ines/profile/card#me", how);
    expect(named()).toEqual([AGENT, ...added]);
    expect(typeWebId(WEBID.replace("https://", ""), how)).toMatch(/That is you/);
    await save();
    expect(writes[0].body).toContain(`acl:agent <${INES}>`);
  });

  it("takes http:// and https:// as typed, and refuses what is no address", async () => {
    await panelFor("projects/drafts/");
    expect(typeWebId("http://pod.example/a#me")).toBe("");
    expect(typeWebId("https://pod.example/b#me")).toBe("");
    const listed = [AGENT, "http://pod.example/a#me", "https://pod.example/b#me"];
    for (const nonsense of ["", "hello", "John.Smith", "and/or", "1.5/2", "mailto:a@b.example", "a@b.example/x", "javascript:alert(1)", "javascript:a.b/x", "ftp://pod.example/x", "//pod.example/x", "/profile/card#me", "pod.example/a b"]) {
      expect(typeWebId(nonsense), nonsense).toBe("That is not a WebID: it starts with https:// and usually ends with #me.");
    }
    expect(named()).toEqual(listed);
  });

  it("writes nothing when the rules changed after the panel read them", async () => {
    await panelFor("projects/drafts/");
    choose('input[value="me"]');
    pod[POD + "projects/drafts/.acl"].etag = '"someone-else"';
    app.querySelector<HTMLFormElement>("#access")!.requestSubmit();
    await until(() => document.querySelector(".toast"));
    expect(document.querySelector(".toast")!.textContent).toMatch(/changed after this screen read them/);
    expect(writes).toHaveLength(0);
  });

  it("inherits from its parent again: its own rules removed, with If-Match", async () => {
    await panelFor("projects/", "projects/public.md");
    choose('input[value="inherit"]');
    expect(app.querySelector("#access")!.textContent).toMatch(/Saving removes the rules of its own: it follows My pod again/);
    expect(writes).toHaveLength(0);
    await save();
    expect(writes[0]).toEqual({ method: "DELETE", url: POD + "projects/public.md.acl", ifMatch: '"pacl"', ifNoneMatch: undefined, body: undefined });
  });

  it("opens the parent's access from an item that inherits it", async () => {
    await panelFor("projects/", "projects/readme.md");
    app.querySelector<HTMLButtonElement>(`[data-open-access="${POD}"]`)!.click();
    await until(() => app.querySelector("#drawer-title")!.textContent === "Who can access My pod" && app.querySelector("#access fieldset"));
    expect(document.activeElement!.id).toBe("drawer-title");
  });

  it("never offers to inherit on the pod root, and shows the technical rules read only", async () => {
    await panelFor("");
    expect(app.querySelector('input[value="inherit"]')).toBeNull();
    expect(app.querySelector("#technical pre")!.textContent).toContain("acl:Authorization");
    expect(app.querySelector("#technical textarea")).toBeNull();
  });

  it("says who reaches only the folder; a person put back in reaches what is inside", async () => {
    const ana = "https://pod.example/ana/profile/card#me";
    pod[POD + "projects/drafts/.acl"].body = acl("./", true, `<#p> a acl:Authorization; acl:agentClass <http://xmlns.com/foaf/0.1/Agent>; acl:accessTo <./>; acl:mode acl:Read.
<#a> a acl:Authorization; acl:agent <${ana}>; acl:accessTo <./>; acl:mode acl:Read.`);
    await panelFor("projects/drafts/");
    const line = () => app.querySelector("#access > .is-warn")!.textContent;
    expect(line()).toMatch(/^On this folder only, not on what is inside: .*ana.* \(can read\), anyone with the link \(can read\)\./i);
    app.querySelector<HTMLButtonElement>(`[data-remove="${ana}"]`)!.click();
    app.querySelector<HTMLInputElement>("#add-webid")!.value = ana;
    app.querySelector<HTMLButtonElement>("#add-person")!.click();
    expect(line()).toMatch(/what is inside: anyone with the link \(can read\)\./);
    await save();
    const blocks = writes[0].body!.split("\n\n");
    expect(blocks.find((b) => b.includes(ana))).toContain("acl:default");
    expect(blocks.find((b) => b.includes("foaf:Agent;"))).not.toContain("acl:default");
  });

  it("does not offer to inherit from a folder that would leave you out", async () => {
    const root = pod[POD + ".acl"];
    root.body = String(root.body).replace(/acl:default <\.\/>;/, "");
    await panelFor("projects/drafts/");
    expect(app.querySelector('input[value="people"]')).not.toBeNull();
    expect(app.querySelector('input[value="inherit"]')).toBeNull();
  });

  it("locks the panel on rules it has no words for", async () => {
    pod[POD + "projects/drafts/.acl"].body += `\n<#g> a acl:Authorization; acl:agentGroup <https://x.example/g#team>; acl:accessTo <./>; acl:mode acl:Read.`;
    await panelFor("projects/drafts/");
    expect(app.querySelector("#access-save")).toBeNull();
    expect(app.querySelector("#access .is-warn")!.textContent).toMatch(/no words for/);
  });
});

describe("C3 — writing files", () => {
  const type = (selector: string, value: string) => {
    const el = app.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!;
    el.value = value;
    el.dispatchEvent(new Event("input"));
  };

  it("creates a folder only where nothing is yet, and refuses a name with a slash", async () => {
    await mount("projects/");
    await reading;
    app.querySelector<HTMLButtonElement>("#new-folder")!.click();
    expect(document.activeElement!.id).toBe("new-name");

    type("#new-name", "a/b");
    app.querySelector<HTMLFormElement>("#create-form")!.requestSubmit();
    await until(() => app.querySelector("#create-form .error"));
    expect(app.querySelector("#create-form .error")!.textContent).toMatch(/slash/);
    expect(writes).toHaveLength(0);

    type("#new-name", "ideas");
    app.querySelector<HTMLFormElement>("#create-form")!.requestSubmit();
    await until(() => writes.length);
    expect(writes[0]).toMatchObject({ method: "PUT", url: POD + "projects/ideas/", ifNoneMatch: "*" });
  });

  it("creates a file and opens it in the editor", async () => {
    await mount("projects/");
    await reading;
    app.querySelector<HTMLButtonElement>("#new-file")!.click();
    type("#new-name", "plan.md");
    app.querySelector<HTMLFormElement>("#create-form")!.requestSubmit();
    await until(() => location.hash === "#/p/projects/plan.md");
    expect(writes[0]).toMatchObject({ method: "PUT", url: POD + "projects/plan.md", ifNoneMatch: "*", body: "# plan\n" });
    await showPlaces({ name: "places", path: "projects/plan.md" });
    expect(app.querySelector<HTMLTextAreaElement>("#source")!.value).toBe("# plan\n");
  });

  it("uploads each file under its own name, never over one already there", async () => {
    await mount("projects/");
    await reading;
    const input = app.querySelector<HTMLInputElement>("#upload-input")!;
    Object.defineProperty(input, "files", {
      value: [new File(["x"], "new.txt", { type: "text/plain" }), new File(["y"], "readme.md", { type: "text/markdown" })],
    });
    expect(isSending()).toBe(false);
    held = (url) => url.endsWith("new.txt");
    input.dispatchEvent(new Event("change"));
    await until(() => waiting.length);
    expect(isSending(), "Reload is told").toBe(true);
    release();
    await until(() => document.querySelector(".toast"));
    expect(isSending()).toBe(false);
    expect(writes.map((w) => [w.url, w.ifNoneMatch])).toEqual([
      [POD + "projects/new.txt", "*"],
      [POD + "projects/readme.md", "*"],
    ]);
    expect(pod[POD + "projects/readme.md"].body).toContain("# Projects");
    expect(document.querySelector(".toast")!.textContent).toMatch(/1 of 2 uploaded.*readme\.md is already there/);
  });

  it("edits beside the preview and saves only over the version opened", async () => {
    await mount("projects/readme.md");
    await reading;
    app.querySelector<HTMLButtonElement>("#edit")!.click();
    expect(app.querySelector(".editor")!.classList.contains("is-side")).toBe(true);
    expect(app.querySelector<HTMLButtonElement>("#editor-save")!.disabled).toBe(true);

    type("#source", "# Projects, renamed");
    expect(app.querySelector<HTMLElement>("#unsaved")!.hidden).toBe(false);
    app.querySelector<HTMLButtonElement>("#editor-save")!.click();
    await until(() => document.querySelector(".toast"));
    expect(writes[0]).toMatchObject({ method: "PUT", url: POD + "projects/readme.md", ifMatch: '"m"', body: "# Projects, renamed" });
    expect(app.querySelector<HTMLElement>("#unsaved")!.hidden).toBe(true);
  });

  it("writes nothing over someone else's change, keeps your text, and lets you choose", async () => {
    await mount("projects/readme.md");
    await reading;
    app.querySelector<HTMLButtonElement>("#edit")!.click();
    type("#source", "mine");
    pod[POD + "projects/readme.md"] = { body: "theirs", type: "text/markdown", etag: '"theirs"' };
    app.querySelector<HTMLButtonElement>("#editor-save")!.click();
    await until(() => app.querySelector("#save-over"));
    expect(pod[POD + "projects/readme.md"].body).toBe("theirs");
    expect(app.querySelector<HTMLTextAreaElement>("#source")!.value).toBe("mine");

    app.querySelector<HTMLButtonElement>("#save-over")!.click();
    await until(() => pod[POD + "projects/readme.md"].body === "mine");
    expect(writes.at(-1)!.ifMatch).toBe('"theirs"');
  });

  it("keeps unsaved text while you look elsewhere, and asks before closing it", async () => {
    await mount("projects/readme.md");
    await reading;
    app.querySelector<HTMLButtonElement>("#edit")!.click();
    expect(hasUnsaved()).toBe(false);
    type("#source", "half written");
    await open("projects/");
    expect(hasUnsaved(), "Reload is told, with another screen open").toBe(true);
    await open("projects/readme.md");
    expect(app.querySelector<HTMLTextAreaElement>("#source")!.value).toBe("half written");

    app.querySelector<HTMLButtonElement>("#editor-close")!.click();
    expect(app.querySelector("#discard")).toBeTruthy();
    app.querySelector<HTMLButtonElement>("#keep-editing")!.click();
    expect(app.querySelector<HTMLTextAreaElement>("#source")!.value).toBe("half written");
    app.querySelector<HTMLButtonElement>("#editor-close")!.click();
    app.querySelector<HTMLButtonElement>("#discard")!.click();
    expect(app.querySelector("#source")).toBeNull();
    expect(app.querySelector(".preview h1")!.textContent).toBe("Projects");
    expect(writes).toHaveLength(0);
  });

  it("offers Edit only for text it can show", async () => {
    await mount("projects/logo.png");
    await reading;
    expect(app.querySelector("#edit")).toBeNull();
  });
});

describe("C4 — rename, move, delete", () => {
  async function select(folder: string, item: string): Promise<void> {
    await mount(folder);
    await reading;
    menuFor(POD + item);
    await until(() => app.querySelector("[data-change]"));
  }

  it("renames a file with its rules: copy, rules before content, then delete", async () => {
    await select("projects/", "projects/public.md");
    app.querySelector<HTMLButtonElement>('[data-change="rename"]')!.click();
    const input = app.querySelector<HTMLInputElement>("#rename-name")!;
    expect(input.value).toBe("public.md");
    input.value = "open.md";
    app.querySelector<HTMLFormElement>("#change-form")!.requestSubmit();
    await until(() => document.querySelector(".toast")?.textContent?.includes("Moved"));
    expect(writes.map((w) => `${w.method} ${w.url.slice(POD.length)}`)).toEqual([
      "PUT projects/open.md",
      "PUT projects/open.md.acl",
      "PUT projects/open.md",
      "DELETE projects/public.md",
      "DELETE projects/public.md.acl",
    ]);
    expect(pod[POD + "projects/open.md"].body).toBe("# Public");
    expect(pod[POD + "projects/open.md.acl"].body).toContain("acl:agentClass foaf:Agent");
  });

  it("asks before deleting a folder, with how many items are inside", async () => {
    await select("", "projects/");
    app.querySelector<HTMLButtonElement>('[data-change="delete"]')!.click();
    await until(() => app.querySelector("#change-form")!.textContent!.includes("items inside"));
    expect(app.querySelector("#change-form")!.textContent).toMatch(/Delete projects and the 8 items inside\? This cannot be undone\./);
    expect(writes).toHaveLength(0);
    app.querySelector<HTMLButtonElement>("#delete-confirm")!.click();
    await until(() => document.querySelector(".toast")?.textContent?.includes("Deleted"));
    expect(writes.every((w) => w.method === "DELETE")).toBe(true);
    expect(writes.at(-1)!.url).toBe(POD + "projects/");
  });

  it("offers as destinations the folders seen, never the item itself or where it is", async () => {
    await mount("");
    await reading;
    await open("projects/");
    menuFor(`${POD}projects/drafts/`);
    await until(() => app.querySelector("[data-change]"));
    app.querySelector<HTMLButtonElement>('[data-change="move"]')!.click();
    const options = [...app.querySelectorAll<HTMLOptionElement>("#move-to option")].map((o) => o.textContent);
    expect(options).toEqual(["My pod"]);
  });

  it("never offers to move or delete the pod itself", async () => {
    await mount("");
    await reading;
    menuFor(POD);
    expect(app.querySelector("[data-change]")).toBeNull();
    expect(app.querySelector(".item-menu")!.textContent).toMatch(/Your pod itself cannot be moved or deleted/);
  });
});

describe("C5 — following", () => {
  let signedOut = 0;
  const X = "https://other.example/xavier/shared/";
  const LIST = POD + "settings/following.ttl";
  const followingTtl = (entries: string) => `@prefix hs: <https://pod.nicolasdb.eu/hyperscope/vocab#>. @prefix schema: <http://schema.org/>. @prefix dct: <http://purl.org/dc/terms/>.
${entries}`;
  const xavier = `<#x> a hs:Followed; schema:url <${X}>; dct:title "Xavier's folder"; schema:abstract "2 items: guide.md, plan.pdf"; dct:modified "2026-09-20T10:00:00Z"^^<http://www.w3.org/2001/XMLSchema#dateTime>.`;

  async function go(route: { name: "following" } | { name: "followed"; address: string }): Promise<void> {
    window.history.replaceState(null, "", "/");
    reading = mountPlaces(app, route, { webId: WEBID, podUrl: POD, names: new Map(), loadGroups: async () => [], signOut: () => void signedOut++ });
    await reading;
  }

  beforeEach(() => {
    signedOut = 0;
    pod[LIST] = { body: followingTtl(xavier), etag: '"f1"' };
    pod[X] = { body: listing(["guide.md", "plan.pdf"]), etag: '"x1"' };
    pod[X + "guide.md"] = { body: "# Fablab guide\n\nHow it works.", type: "text/markdown", etag: '"g"' };
  });

  it("lists what you follow from your own pod only, never reading theirs", async () => {
    await go({ name: "following" });
    expect(app.querySelector(".fcard")!.textContent).toContain("Xavier's folder");
    expect(app.querySelector(".fcard")!.textContent).toContain("2 items: guide.md, plan.pdf");
    expect(requests.filter((r) => !r.includes(POD))).toEqual([]);
    expect(app.querySelector(".places-side")!.textContent).toContain("Xavier's folder");
  });

  it("side list: the Followed heading opens them all; + Add an address opens the form, from anywhere", async () => {
    await go({ name: "followed", address: X });
    const side = app.querySelector(".places-side")!;
    expect(side.querySelector<HTMLAnchorElement>("a.group-link")!.textContent).toBe("Followed");
    expect(side.querySelector("a.group-link")!.getAttribute("href")).toBe("#/f");
    expect(side.querySelector(".places-note")).toBeNull();
    side.querySelector<HTMLAnchorElement>("#side-add-follow")!.click();
    await showPlaces({ name: "following" });
    expect(app.querySelector("#follow-form")).not.toBeNull();
    expect(app.querySelector("a.group-link")!.getAttribute("aria-current")).toBe("page");
    // Already there: the form opens without going anywhere.
    await showPlaces({ name: "following" });
    app.querySelector<HTMLButtonElement>("#follow-cancel")?.click();
    app.querySelector<HTMLAnchorElement>("#side-add-follow")!.click();
    expect(app.querySelector("#follow-form")).not.toBeNull();
  });

  it("with nothing followed yet, shows the form at once, with nothing to cancel", async () => {
    pod[LIST] = { status: 404 };
    await go({ name: "following" });
    await until(() => app.querySelector("#follow-form"));
    expect(app.querySelector("#follow-open, #follow-cancel, .fcard")).toBeNull();
  });

  it("keeps an address only once your WebID could read it", async () => {
    await go({ name: "following" });
    app.querySelector<HTMLButtonElement>("#follow-open")!.click();
    const input = app.querySelector<HTMLInputElement>("#follow-address")!;
    input.value = "https://other.example/private/";
    pod["https://other.example/private/"] = { status: 403 };
    app.querySelector<HTMLFormElement>("#follow-form")!.requestSubmit();
    await until(() => app.querySelector("#follow-form .error"));
    expect(app.querySelector("#follow-form .error")!.textContent).toMatch(/cannot read this address \(403\)/);
    expect(writes).toHaveLength(0);

    app.querySelector<HTMLInputElement>("#follow-address")!.value = X + "guide.md";
    app.querySelector<HTMLFormElement>("#follow-form")!.requestSubmit();
    await until(() => writes.length && app.querySelectorAll(".fcard").length === 2);
    expect(writes[0]).toMatchObject({ method: "PUT", url: LIST, ifMatch: '"f1"' });
    expect(writes[0].body).toContain("Fablab guide");
  });

  it("takes the address out of an old open link pasted there", async () => {
    await go({ name: "following" });
    app.querySelector<HTMLButtonElement>("#follow-open")!.click();
    app.querySelector<HTMLInputElement>("#follow-address")!.value = `https://backoffice.example/?open=${X}guide.md`;
    app.querySelector<HTMLFormElement>("#follow-form")!.requestSubmit();
    await until(() => writes.length && app.querySelectorAll(".fcard").length === 2);
    expect(writes[0].body).toContain(`<${X}guide.md>`);
    expect(writes[0].body).not.toContain("backoffice.example");
  });

  it("opens a followed folder read only, and says its owner may see the reads", async () => {
    await go({ name: "followed", address: X });
    expect(app.querySelector(".pill")!.textContent).toBe("Read only");
    expect(app.textContent).toMatch(/other\.example may see these reads in its access log/);
    expect([...app.querySelectorAll(".item-name")].map((c) => c.textContent!.trim())).toEqual(["guide.md", "plan.pdf"]);
    expect(app.querySelector("#new-folder, #upload, #edit, [data-change]")).toBeNull();
    // What was seen changed ("2 items" stays, the date moved): kept on your pod.
    await until(() => writes.length);
    expect(writes[0]).toMatchObject({ method: "PUT", url: LIST, ifMatch: '"f1"' });
  });

  it("says an address can no longer be read, and keeps it", async () => {
    pod[X] = { status: 403 };
    await go({ name: "followed", address: X });
    expect(app.querySelector('[role="alert"]')!.textContent).toMatch(/This account may not open it[\s\S]*It stays in your list until you unfollow it\./);
    await until(() => writes.length);
    expect(writes[0].body).toContain("unreadableSince");
    expect(writes[0].body).toContain(X);
  });

  it("reads the same for a forbidden and a missing file, in or out of the list, and claims the list only when it is there", async () => {
    const screen = async (address: string, status: number) => {
      pod[address] = { status };
      forgetPlaces();
      await go({ name: "followed", address });
      return app.querySelector(".places-main")!.innerHTML;
    };
    const other = "https://other.example/private/plan.md";
    const forbidden = await screen(other, 403);
    expect(await screen(other, 404)).toBe(forbidden);
    expect(forbidden).toContain("This account may not open it");
    expect(forbidden).toContain("Ask the person who sent you the link, or sign in with another account.");
    expect(forbidden).not.toMatch(/your list|403|404|follow-this|You read it|Read only/);
    // Inside a followed folder, the file itself is not in the list.
    expect(await screen(X + "gone.md", 404)).not.toContain("your list");
    pod[LIST] = { body: followingTtl(xavier), etag: `"f1"` };
    const listed = await screen(X, 403);
    pod[LIST] = { body: followingTtl(xavier), etag: `"f1"` };
    expect(await screen(X, 404)).toBe(listed);
    expect(listed).toContain("It stays in your list until you unfollow it.");
  });

  it("keeps other failures apart: a server in trouble does not say the account may not open it", async () => {
    pod["https://other.example/x.md"] = { status: 500 };
    await go({ name: "followed", address: "https://other.example/x.md" });
    expect(app.querySelector('[role="alert"]')!.textContent).toMatch(/This cannot be read now/);
    expect(app.querySelector("#other-account, #follow-this")).toBeNull();
  });

  it("signs in with another account with the file still waiting", async () => {
    const other = "https://other.example/private/plan.md";
    pod[other] = { status: 403 };
    await go({ name: "followed", address: other });
    app.querySelector<HTMLButtonElement>("#other-account")!.click();
    expect(sessionStorage.getItem("solid-backoffice.open")).toBe(other);
    expect(signedOut).toBe(1);
    const { switching } = await import("./invite");
    expect(switching.account).toBe(true);
    switching.account = false;
    sessionStorage.clear();
  });

  it("unfollows, with a way to undo it", async () => {
    await go({ name: "followed", address: X });
    await until(() => writes.length); // the visit
    writes.length = 0;
    app.querySelector<HTMLButtonElement>("#unfollow")!.click();
    await until(() => document.querySelector(".toast-undo"));
    expect(pod[LIST].body).not.toContain(X);
    document.querySelector<HTMLButtonElement>(".toast-undo")!.click();
    await until(() => String(pod[LIST].body).includes(X));
  });

  it("marks a favourite", async () => {
    await go({ name: "followed", address: X });
    await until(() => writes.length);
    app.querySelector<HTMLButtonElement>("#favourite")!.click();
    await until(() => String(pod[LIST].body).includes("favourite"));
    await until(() => app.querySelector("#favourite")?.getAttribute("aria-pressed") === "true");
    expect(document.querySelector(".toast")!.textContent).toContain("Added to your favourites.");
    expect(app.querySelector("#favourite")!.textContent).toBe("Remove from favourites");
    app.querySelector<HTMLButtonElement>("#favourite")!.click();
    await until(() => app.querySelector("#favourite")?.getAttribute("aria-pressed") === "false");
    expect(document.querySelector(".toast")!.textContent).toContain("Removed from your favourites.");
  });
});

describe("C6 — the technical rules, edited by hand", () => {
  const ACL = POD + "projects/drafts/.acl";

  async function editRaw(): Promise<HTMLTextAreaElement> {
    await panelFor("projects/drafts/");
    app.querySelector<HTMLButtonElement>("#raw-edit")!.click();
    return app.querySelector<HTMLTextAreaElement>("#raw-acl")!;
  }

  async function typeRaw(text: string): Promise<void> {
    const area = app.querySelector<HTMLTextAreaElement>("#raw-acl")!;
    area.value = text;
    area.dispatchEvent(new Event("input"));
    await new Promise((r) => setTimeout(r, 350)); // the checks follow typing after a pause
  }

  it("says what changes in the panel's words, and writes only on the second tap", async () => {
    const area = await editRaw();
    const next = area.value.replace(/(acl:agent <https:\/\/pod\.example\/hs\/agent#me>;[\s\S]*?acl:mode) acl:Read\./, "$1 acl:Read, acl:Append.");
    expect(next).not.toBe(area.value);
    await typeRaw(next);
    expect(app.querySelector(".technical")!.textContent).toContain("HyperScope's agent: can read becomes read and add.");

    app.querySelector<HTMLButtonElement>("#raw-save")!.click();
    expect(writes).toHaveLength(0);
    expect(app.querySelector("#raw-save")!.textContent).toBe("Save anyway: I checked these rules");
    app.querySelector<HTMLButtonElement>("#raw-save")!.click();
    await until(() => writes.length);
    expect(writes[0]).toMatchObject({ method: "PUT", url: ACL, ifMatch: '"dacl"', body: next });
  });

  it("typing again after the first tap asks for two taps again", async () => {
    const area = await editRaw();
    await typeRaw(area.value + "\n");
    app.querySelector<HTMLButtonElement>("#raw-save")!.click();
    await typeRaw(area.value + "\n\n");
    expect(app.querySelector("#raw-save")!.textContent).toBe("Save");
  });

  it("will not save rules that are not Turtle, or that take your Control away", async () => {
    const area = await editRaw();
    const original = area.value;
    await typeRaw(original + "\n<#broken> a");
    expect(app.querySelector<HTMLButtonElement>("#raw-save")!.disabled).toBe(true);
    expect(app.querySelector(".checks-list")!.textContent).toMatch(/Not valid Turtle/);

    await typeRaw(original.replace("acl:Read, acl:Write, acl:Control", "acl:Read, acl:Write"));
    expect(app.querySelector<HTMLButtonElement>("#raw-save")!.disabled).toBe(true);
    expect(app.querySelector(".checks-list")!.textContent).toMatch(/You would lose Control/);

    await typeRaw(original.replace("acl:Read, acl:Write, acl:Control", "acl:Write, acl:Control"));
    expect(app.querySelector<HTMLButtonElement>("#raw-save")!.disabled).toBe(true);
    expect(app.querySelector(".checks-list")!.textContent).toMatch(/You keep Control[\s\S]*You would lose Read[\s\S]*acl:Read/);

    const quoted = original.replace(/acl:agent <([^>]+)>/, 'acl:agent "$1"');
    expect(quoted).not.toBe(original);
    await typeRaw(quoted);
    expect(app.querySelector<HTMLButtonElement>("#raw-save")!.disabled).toBe(true);
    expect(app.querySelector(".checks-list")!.textContent).toMatch(/You would lose Control\. .*between < and >/);
  });

  it("writes nothing when the rules changed after they were opened", async () => {
    const area = await editRaw();
    await typeRaw(area.value + "\n");
    pod[ACL].etag = '"someone-else"';
    app.querySelector<HTMLButtonElement>("#raw-save")!.click();
    app.querySelector<HTMLButtonElement>("#raw-save")!.click();
    await until(() => app.querySelector(".technical .error"));
    expect(app.querySelector(".technical .error")!.textContent).toMatch(/changed after this screen read them/);
    expect(pod[ACL].etag).toBe('"someone-else"');
  });

  it("offers no hand editing for rules an item only follows", async () => {
    await panelFor("projects/", "projects/readme.md");
    expect(app.querySelector("#raw-edit")).toBeNull();
    expect(app.querySelector("#technical")!.textContent).toMatch(/give it rules of its own first/);
  });
});

describe("4b — who can open it, said when the link is copied", () => {
  const DRAFTS = POD + "projects/drafts/";
  const README = POD + "projects/readme.md";
  const FOAF_AGENT = "acl:agentClass <http://xmlns.com/foaf/0.1/Agent>";
  let copied: string[] = [];

  /** drafts/'s own rules: the owner, then one authorization per line of `grants`. */
  const drafts = (...grants: string[]) => {
    const own = grants.map((g, i) => `<#g${i}> a acl:Authorization; ${g}; acl:accessTo <./>; acl:default <./>.`);
    pod[DRAFTS + ".acl"] = { body: acl("./", true, own.join("\n")), etag: `"d${++version}"` };
  };
  const reads = (...who: string[]) => `acl:agent ${who.map((w) => `<${w}>`).join(", ")}; acl:mode acl:Read`;
  const person = (n: number) => `https://pod.example/p${n}/profile/card#me`;

  const said = () => app.querySelector("#asked p")?.textContent ?? "";
  const link = () => app.querySelector<HTMLButtonElement>(".menu-copy [data-copy]")!;
  const answered = () => until(() => said() && !said().includes("Checking"));
  const message = () => app.querySelector<HTMLElement>("#asked [data-copy]")!.dataset.copy!;

  /** Opens the item's menu, waits for it, and presses "Copy link". */
  async function press(url = DRAFTS): Promise<string> {
    menuFor(url);
    await until(() => app.querySelector("#change-access:not([disabled]), .item-menu .error"));
    link().click();
    await answered();
    return said();
  }

  beforeEach(async () => {
    copied = [];
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async (t: string) => void copied.push(t) }, configurable: true });
    pod[INES.split("#")[0]] = { body: `<#me> <http://xmlns.com/foaf/0.1/name> "Inès".`, etag: '"ines"' };
  });
  const start = async () => {
    await mount("projects/");
    await reading;
  };

  it.each([
    ["nobody else", [], "Only you can open this."],
    ["a mailto: address, as the server's pod template writes", [reads("mailto:amina@example.org")], "Only you can open this."],
    ["a tel: address", [reads("tel:+3225550100")], "Only you can open this."],
    ["a urn: beside a person", [reads("urn:uuid:6f1c1f0e-0000-4000-8000-000000000000", INES)], "Only you and Inès can open this."],
    ["one person", [reads(INES)], "Only you and Inès can open this."],
    ["a person and an agent", [reads(INES), reads(AGENT)], "Only you, Inès and HyperScope's agent can open this."],
    ["three", [reads(INES, AGENT, NEIL)], "Only you, Inès, HyperScope's agent and neil can open this."],
    ["more than three", [reads(INES, AGENT, NEIL, person(1))], "Only you and 4 others can open this."],
    ["anyone", [`${FOAF_AGENT}; acl:mode acl:Read`], "Anyone with the link can open this."],
    ["anyone signed in", ["acl:agentClass acl:AuthenticatedAgent; acl:mode acl:Read", reads(INES)], "Anyone signed in can open this, with any account."],
    ["Append, Write or Control without Read", [`acl:agent <${INES}>; acl:mode acl:Append, acl:Write`, `acl:agent <${NEIL}>; acl:mode acl:Control`, `${FOAF_AGENT}; acl:mode acl:Append`], "Only you can open this."],
    ["a group", [`acl:agentGroup <${POD}team#us>; acl:mode acl:Read`], "This app cannot tell who can open this."],
    ["an app", [`acl:agent <${INES}>; acl:origin <https://app.example>; acl:mode acl:Read`], "This app cannot tell who can open this."],
    ["foaf:Agent written as a person", ["acl:agent <http://xmlns.com/foaf/0.1/Agent>; acl:mode acl:Read"], "This app cannot tell who can open this."],
    ["AuthenticatedAgent written as a person", ["acl:agent acl:AuthenticatedAgent; acl:mode acl:Read"], "This app cannot tell who can open this."],
    ["public, with a rule it does not know", [`${FOAF_AGENT}; acl:mode acl:Read`, `acl:agentGroup <${POD}team#us>; acl:mode acl:Read`], "This app cannot tell who can open this."],
  ])("says who reads it: %s", async (_what, grants, words) => {
    drafts(...grants);
    await start();
    expect(await press()).toBe(`Link copied. ${words}`);
    expect(copied).toEqual([DRAFTS]);
  });

  it.each([
    ["nobody", [], "This app cannot tell who can open this."],
    ["someone else", [reads(INES)], "This app cannot tell who can open this."],
    ["you, in a rule of its own", [reads(WEBID)], "Only you can open this."],
    ["anyone", [`${FOAF_AGENT}; acl:mode acl:Read`], "Anyone with the link can open this."],
    ["anyone signed in", ["acl:agentClass acl:AuthenticatedAgent; acl:mode acl:Read"], "Anyone signed in can open this, with any account."],
  ])("never says you can when you have Control without Read: Read is for %s", async (_who, grants, words) => {
    drafts(...grants);
    const rules = pod[DRAFTS + ".acl"];
    rules.body = String(rules.body).replace("acl:Read, acl:Write, acl:Control", "acl:Control");
    pod[DRAFTS] = { body: listing(["idea.md"]), etag: '"d2"' };
    pod[DRAFTS + "idea.md"] = { body: "# Idea", type: "text/markdown", etag: '"idea"' };
    await start();
    expect(await press()).toBe(`Link copied. ${words}`);
    await mount("projects/drafts/");
    await reading;
    expect(await press(DRAFTS + "idea.md")).toBe(`Link copied. ${words}`);
  });

  it("needs a Read that the folder passes on: yours on the folder alone does not count inside", async () => {
    pod[POD + ".acl"].body = acl("./", true, `<#me> a acl:Authorization; acl:agent <${WEBID}>; acl:accessTo <./>; acl:mode acl:Read.`)
      .replace("acl:Read, acl:Write, acl:Control", "acl:Control");
    await start();
    expect(await press(README)).toBe("Link copied. This app cannot tell who can open this.");
    await mount("");
    await reading;
    expect(await press(POD)).toBe("Link copied. Only you can open this.");
  });

  it.each([
    ["public in quotes", 'acl:agentClass "http://xmlns.com/foaf/0.1/Agent"'],
    ["signed in, in quotes", 'acl:agentClass "http://www.w3.org/ns/auth/acl#AuthenticatedAgent"'],
    ["a person in quotes", `acl:agent "${INES}"`],
    ["a list of people", `acl:agent (<${INES}> <${NEIL}>)`],
  ])("cannot tell, and the panel offers no Save that would make it a real grant: %s", async (_what, who) => {
    drafts(`${who}; acl:mode acl:Read`);
    await start();
    expect(await press()).toBe("Link copied. This app cannot tell who can open this.");
    app.querySelector<HTMLButtonElement>("#asked-person")!.click();
    expect(app.querySelector("#access")!.textContent).toContain("no words for yet");
    expect(app.querySelector("#access-save, #add-webid")).toBeNull();
    expect(app.querySelectorAll('input[name="visibility"]:not([disabled])')).toHaveLength(0);
    expect(writes).toEqual([]);
  });

  it("counts inherited rules, and only what a folder passes on", async () => {
    pod[POD + ".acl"].body = acl("./", true, `<#p> a acl:Authorization; ${FOAF_AGENT}; acl:accessTo <./>; acl:mode acl:Read.
<#i> a acl:Authorization; acl:agent <${INES}>; acl:accessTo <./>; acl:default <./>; acl:mode acl:Read.`);
    await start();
    expect(await press(README)).toBe("Link copied. Only you and Inès can open this.");
    await mount("");
    await reading;
    expect(await press(POD)).toBe("Link copied. Anyone with the link can open this.");
  });

  it("never guesses: rules refused, missing up to the pod, of another kind, or not rules at all", async () => {
    await start();
    const cases: [string, Doc | undefined][] = [
      [DRAFTS + ".acl", { status: 403 }],
      [DRAFTS + ".acl", { body: `<#r> a <http://www.w3.org/ns/solid/acp#AccessControlResource>.`, etag: '"acp"' }],
      [DRAFTS + ".acl", { body: "", etag: '"empty"' }],
      [DRAFTS + ".acl", { body: "<html>Sign in</html>", type: "text/html", etag: '"html"' }],
    ];
    for (const [url, doc] of cases) {
      pod[url] = doc!;
      expect(await press()).toBe("Link copied. This app cannot tell who can open this.");
    }
    delete pod[POD + ".acl"];
    expect(await press(README)).toBe("Link copied. This app cannot tell who can open this.");
  });

  it("says it could not check when the server fails, or there is no answer", async () => {
    await start();
    pod[DRAFTS + ".acl"] = { status: 500 };
    expect(await press()).toBe("Link copied. Could not check who can open this.");
    const { whyNot, within } = await import("./who-opens");
    const slow = await within(new Promise(() => {}), 5).catch((err) => whyNot(err).words);
    expect(slow).toBe("Could not check who can open this.");
    expect(whyNot(new TypeError("Failed to fetch")).words).toBe("Could not check who can open this.");
    expect(whyNot(Object.assign(new Error(), { status: 401 })).words).toBe("Could not check who can open this.");
  });

  it("copies first, and says it is checking until the rules are read", async () => {
    await start();
    menuFor(DRAFTS);
    await until(() => app.querySelector("#change-access:not([disabled])"));
    held = (url) => url.endsWith(".acl");
    link().click();
    expect(copied).toEqual([DRAFTS]); // in the press itself
    await until(() => said() === "Link copied. Checking who can open it…");
    expect(app.querySelector("#asked button")).toBeNull();
    release();
    await answered();
    expect(said()).toBe("Link copied. Only you and HyperScope's agent can open this.");
  });

  it("reads the rules at the press, not those the menu read: the sentence, the chips and the panel agree", async () => {
    await start();
    menuFor(DRAFTS);
    await until(() => app.querySelector("#change-access:not([disabled])"));
    expect(chips()).toEqual(["You", "HyperScope's agent"]);
    drafts(reads(INES)); // elsewhere, meanwhile
    link().click();
    await answered();
    expect(said()).toBe("Link copied. Only you and Inès can open this.");
    expect(chips()).toEqual(["You", "Inès"]);
    app.querySelector<HTMLButtonElement>("#asked-person")!.click();
    expect(app.querySelector(".people")!.textContent).toContain("Inès");
  });

  it("stops waiting for the rules after 8 seconds, and a later answer changes nothing", async () => {
    await start();
    menuFor(DRAFTS);
    await until(() => app.querySelector("#change-access:not([disabled])"));
    held = (url) => url === DRAFTS + ".acl";
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      link().click();
      await vi.advanceTimersByTimeAsync(7900);
      expect(said()).toBe("Link copied. Checking who can open it…");
      await vi.advanceTimersByTimeAsync(200);
      expect(said()).toBe("Link copied. Could not check who can open this.");
    } finally {
      vi.useRealTimers();
    }
    release();
    for (let i = 0; i < 10; i++) await settle();
    expect(said()).toBe("Link copied. Could not check who can open this.");
  });

  it("shows no earlier answer when a menu opens again", async () => {
    await start();
    await press();
    menuFor(README);
    menuFor(DRAFTS);
    expect(said()).toBe("");
    expect(app.querySelector("#asked button")).toBeNull();
  });

  it("drops a late answer: two copies in a row, answered out of order", async () => {
    await start();
    menuFor(DRAFTS);
    await until(() => app.querySelector("#change-access:not([disabled])"));
    held = (url) => url === DRAFTS + ".acl";
    link().click();
    await settle();
    expect(await press(README)).toBe("Link copied. Only you can open this.");
    release(); // the first answer, now
    for (let i = 0; i < 10; i++) await settle();
    expect(said()).toBe("Link copied. Only you can open this.");
    expect(chips()).toEqual(["You"]);
    expect(copied).toEqual([DRAFTS, README]);
  });

  it("drops the older of two answers about the same item", async () => {
    await start();
    menuFor(DRAFTS);
    await until(() => app.querySelector("#change-access:not([disabled])"));
    held = (url) => url === DRAFTS + ".acl";
    link().click();
    await settle();
    const older = waiting.splice(0);
    held = null;
    drafts(); // Only you, from now on
    link().click();
    await answered();
    expect(said()).toBe("Link copied. Only you can open this.");
    drafts(`${FOAF_AGENT}; acl:mode acl:Read`); // what the first reading will find
    older.forEach((go) => go());
    for (let i = 0; i < 10; i++) await settle();
    expect(said()).toBe("Link copied. Only you can open this.");
    expect(chips()).toEqual(["You"]);
    app.querySelector<HTMLButtonElement>("#change-access")!.click();
    expect(app.querySelector<HTMLInputElement>('input[value="link"]')!.checked).toBe(false);
  });

  it("keeps the press's reading when the menu's own, slower, comes after it", async () => {
    await start();
    held = (url) => url === DRAFTS + ".acl";
    menuFor(DRAFTS);
    await settle();
    await settle();
    const older = waiting.splice(0);
    expect(older.length).toBeGreaterThan(0);
    held = null;
    drafts();
    link().click();
    await answered();
    drafts(reads(INES)); // what the menu's reading finds
    older.forEach((go) => go());
    for (let i = 0; i < 10; i++) await settle();
    expect(said()).toBe("Link copied. Only you can open this.");
    expect(chips()).toEqual(["You"]);
  });

  it("leads to the panel, and writes nothing: a person to type, or anyone picked but not saved", async () => {
    drafts();
    await start();
    await press();
    app.querySelector<HTMLButtonElement>("#asked-person")!.click();
    expect(document.activeElement!.id).toBe("add-webid");
    expect(app.querySelector<HTMLButtonElement>("#access-save")!.disabled).toBe(true);
    app.querySelector<HTMLButtonElement>("#drawer-close")!.click();

    await press();
    app.querySelector<HTMLButtonElement>("#asked-public")!.click();
    expect(app.querySelector<HTMLInputElement>('input[value="link"]')!.checked).toBe(true);
    expect(app.querySelector("#access")!.textContent).toContain("anyone who has the address can open this folder and everything inside it");
    expect(document.activeElement!.id).toBe("drawer-title"); // not on Save: it asks first
    expect(writes).toEqual([]);
    await save();
    expect(writes).toHaveLength(1);
    expect(await press()).toBe("Link copied. Anyone with the link can open this.");
  });

  it("starts from inherited rules, and says only the file is opened by a file's", async () => {
    await start();
    await press(README);
    app.querySelector<HTMLButtonElement>("#asked-person")!.click();
    expect(document.activeElement!.id).toBe("add-webid");
    app.querySelector<HTMLButtonElement>("#drawer-close")!.click();
    await press(README);
    app.querySelector<HTMLButtonElement>("#asked-public")!.click();
    expect(app.querySelector("#access")!.textContent).toContain("anyone who has the address can open this file, without signing in");
    expect(writes).toEqual([]);
  });

  it("offers neither choice once it is public, and changes nothing in rules it does not know", async () => {
    await start();
    await press(POD + "projects/public.md");
    expect(app.querySelector("#asked-person, #asked-public")).toBeNull();
    drafts(`acl:agentGroup <${POD}team#us>; acl:mode acl:Read`);
    await press();
    app.querySelector<HTMLButtonElement>("#asked-public")!.click();
    expect(app.querySelector<HTMLInputElement>('input[value="link"]')!.checked).toBe(false);
    expect(app.querySelector("#access")!.textContent).toContain("no words for yet");
  });

  it("copies a message to send: the item, who shares it, the link, and how to open it unless public", async () => {
    await start();
    await press();
    expect(message()).toBe(`Amina shares the folder “drafts” with you:\n${DRAFTS}\nSign in with the account it was shared with.`);
    app.querySelector<HTMLButtonElement>("#asked [data-copy]")!.click();
    await until(() => document.querySelector(".toast"));
    expect(copied.at(-1)).toBe(message());
    const open = POD + "projects/public.md";
    await press(open);
    expect(message()).toBe(`Amina shares the file “public.md” with you:\n${open}`);
  });

  it("a refused copy shows what to copy, and still says who can open it", async () => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async () => Promise.reject(new Error("no")) }, configurable: true });
    await start();
    expect(await press()).toBe("Only you and HyperScope's agent can open this.");
    expect(document.querySelector(".toast-copy")!.textContent).toBe(DRAFTS);
    app.querySelector<HTMLButtonElement>("#asked [data-copy]")!.click();
    await until(() => document.querySelector(".toast-copy")?.textContent === message());
  });
});

describe("still open inside, after a save that takes access away", () => {
  const PUBLIC = `<#p> a acl:Authorization; acl:agentClass <http://xmlns.com/foaf/0.1/Agent>; acl:accessTo <./>; acl:default <./>; acl:mode acl:Read.`;
  const note = () => app.querySelector<HTMLElement>(".still-open");
  const box = () => app.querySelector<HTMLElement>("#still-open");
  const listed = () => [...app.querySelectorAll<HTMLElement>("[data-still]")].map((b) => b.textContent);
  beforeEach(() => {
    pod[POD + "projects/.acl"] = { body: acl("./", true, PUBLIC), etag: '"pubacl"' };
    pod[POD + "projects/drafts/.acl"] = { body: acl("./", true), etag: '"closed"' };
  });
  async function onlyMe(folder = "projects/"): Promise<void> {
    await panelFor(folder);
    choose('input[value="me"]');
    writes.length = 0;
    await save();
  }

  it("says what is still open, under Save; an item opens its own panel; it stays until dismissed", async () => {
    await onlyMe();
    await until(note);
    expect(note()!.textContent).toMatch(/Still open inside projects\/.*These have rules of their own, so your change did not reach them\. Press a name to change who can access it\.\s+Anyone with the link can read\s*public\.md/s);
    expect(listed()).toEqual(["public.md"]);
    await until(() => app.querySelector("#access-save"));
    expect(app.querySelector("#access-save")!.compareDocumentPosition(note()!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(writes).toHaveLength(1); // the save, and nothing else

    app.querySelector<HTMLButtonElement>("[data-still]")!.click();
    expect(app.querySelector("#drawer-title")!.textContent).toBe("Who can access public.md");
    expect(note()).not.toBeNull();
    app.querySelector<HTMLButtonElement>("#drawer-close")!.click();
    expect(note()).not.toBeNull();
    await open("projects/drafts/");
    expect(note()).not.toBeNull();
    app.querySelector<HTMLButtonElement>("#still-close")!.click();
    expect(note()).toBeNull();
    expect(document.activeElement!.hasAttribute("data-view-title")).toBe(true);
  });

  it("closing the item it named looks again, and the message goes", async () => {
    await onlyMe();
    await until(note);
    app.querySelector<HTMLButtonElement>("[data-still]")!.click();
    await until(() => app.querySelector("#access fieldset"));
    choose('input[value="me"]');
    await save();
    await until(() => !note() && !box()!.textContent!.trim());
    expect(document.querySelector(".toast")!.textContent).toContain("public.md");
  });

  /** What waits for an answer goes on, until the message is there or gone. */
  const finish = async () => {
    release();
    for (let i = 0; i < 40; i++) await settle();
  };
  const looking = () => box()?.textContent!.includes("Looking for what is still open inside projects/");
  const byName = (name: string, address: string) =>
    acl(name, false, `<#p> a acl:Authorization; acl:agentClass <http://xmlns.com/foaf/0.1/Agent>; acl:accessTo <${address}>; acl:mode acl:Read.`);

  it("says it looks at once after the save, even while the folder's own rules do not answer", async () => {
    await panelFor("projects/");
    choose('input[value="me"]');
    writes.length = 0;
    held = (url) => url === POD + "projects/.acl" && writes.length > 0; // saved, then silent
    app.querySelector<HTMLFormElement>("#access")!.requestSubmit();
    await until(() => document.querySelector(".toast")?.textContent!.includes("Saved."));
    expect(looking()).toBe(true);
    await finish();
    expect(listed()).toEqual(["public.md"]);
  });

  it("leaving while it looks: it goes on, and says what it found on the way back, until dismissed", async () => {
    // Two levels: the second is not read yet when the screen is left.
    pod[POD + "projects/drafts/"] = { body: listing(["deep.md"]), etag: '"d2"' };
    pod[POD + "projects/drafts/deep.md"] = { body: "deep", type: "text/markdown", etag: '"deep"' };
    pod[POD + "projects/drafts/deep.md.acl"] = { body: byName("deep.md", "deep.md"), etag: '"dp"' };
    await panelFor("projects/");
    held = (url) => url.startsWith(POD + "projects/public.md");
    choose('input[value="me"]');
    await save();
    expect(looking()).toBe(true);
    app.replaceChildren(); // another tab
    await finish();
    for (let visit = 0; visit < 2; visit++) {
      await mount("");
      await reading;
      expect(listed()).toEqual(["drafts/deep.md", "public.md"]);
      expect(note()!.textContent).not.toContain("Not everything could be checked");
      app.replaceChildren();
    }
    forgetPlaces(); // signed out
    await mount("projects/");
    await reading;
    expect(box()!.textContent!.trim()).toBe("");
  });

  it("giving access elsewhere leaves it alone, running or shown", async () => {
    await panelFor("projects/");
    held = (url) => url.startsWith(POD + "projects/public.md");
    choose('input[value="me"]');
    await save();
    const widen = async (value: string) => {
      app.querySelector<HTMLButtonElement>("#drawer-close")!.click();
      await open("");
      menuFor(POD + "README");
      await until(() => app.querySelector("#change-access:not([disabled])"));
      app.querySelector<HTMLButtonElement>("#change-access")!.click();
      await until(() => app.querySelector("#access fieldset"));
      choose(`input[value="${value}"]`);
      writes.length = 0;
      await save();
    };
    pod[POD + "README"] = { body: "hello", type: "text/plain", etag: '"r"' };
    pod[POD + "other/"] = { body: listing([]), etag: '"o"' };
    await widen("link");
    expect(looking()).toBe(true);
    await finish();
    expect(listed()).toEqual(["public.md"]);
    const { lookInside } = await import("./still-open-view");
    const { loadDraft, savedRules } = await import("./access-panel");
    const draft = await loadDraft(POD + "other/", WEBID, POD);
    const context = { webId: WEBID, podUrl: POD, names: new Map<string, string>() };
    void lookInside({ url: draft.url, before: draft.access, saved: savedRules(draft) }, "pods", context); // unchanged
    draft.visibility = "link";
    void lookInside({ url: draft.url, before: draft.access, saved: savedRules(draft) }, "pods", context);
    expect(listed()).toEqual(["public.md"]);
  });

  it("a renamed item keeps its place in the message, a moved one too, wherever it went", async () => {
    await onlyMe();
    await until(note);
    const { movedStillOpen } = await import("./still-open-view");
    const go = async (from: string, to: string) => {
      const name = to.split("/").pop()!;
      pod[to] = pod[from];
      pod[to + ".acl"] = { body: byName(name, to), etag: '"moved"' };
      delete pod[from];
      delete pod[from + ".acl"];
      pod[POD + "projects/"] = { body: listing(to.startsWith(POD + "projects/") ? [name] : []), etag: `"${to}"` };
      await movedStillOpen(from, to);
    };
    await go(POD + "projects/public.md", POD + "projects/renamed.md");
    expect(listed()).toEqual(["renamed.md"]);
    await go(POD + "projects/renamed.md", POD + "elsewhere/out.md");
    expect(listed()).toEqual(["out.md"]);
    await go(POD + "elsewhere/out.md", POD + "further/out.md");
    expect([...app.querySelectorAll<HTMLElement>("[data-still]")].map((b) => b.dataset.still)).toEqual([POD + "further/out.md"]);
    delete pod[POD + "further/out.md"];
    delete pod[POD + "further/out.md.acl"];
    await movedStillOpen(POD + "further/out.md", null);
    expect(note()).toBeNull();
  });

  /** public.md, named in the message, moved out to elsewhere/. */
  async function movedOut(): Promise<string> {
    await onlyMe();
    await until(note);
    const { movedStillOpen } = await import("./still-open-view");
    const to = POD + "elsewhere/public.md";
    pod[POD + "elsewhere/"] = { body: listing(["public.md"]), etag: '"e"' };
    pod[to] = pod[POD + "projects/public.md"];
    pod[to + ".acl"] = { body: byName("public.md", to), etag: '"out"' };
    delete pod[POD + "projects/public.md"];
    delete pod[POD + "projects/public.md.acl"];
    pod[POD + "projects/"] = { body: listing(["drafts/"]), etag: '"p2"' };
    await movedStillOpen(POD + "projects/public.md", to);
    expect(listed()).toEqual(["public.md"]);
    return to;
  }

  it("closing an item that was moved out looks again, and the message goes", async () => {
    await movedOut();
    app.querySelector<HTMLButtonElement>("[data-still]")!.click();
    await until(() => app.querySelector("#access fieldset"));
    expect(app.querySelector("#drawer-title")!.textContent).toBe("Who can access public.md");
    choose('input[value="me"]');
    writes.length = 0;
    await save();
    await until(() => !box()!.textContent!.trim());
  });

  it("deleting the closed folder keeps what was moved out of it, until that goes too", async () => {
    const out = await movedOut();
    const { movedStillOpen } = await import("./still-open-view");
    for (const url of Object.keys(pod)) if (url.startsWith(POD + "projects/")) delete pod[url];
    await movedStillOpen(POD + "projects/", null);
    expect(listed()).toEqual(["public.md"]);
    expect(note()!.textContent).not.toContain("Not everything could be checked");
    await movedStillOpen(out, null);
    expect(note()).toBeNull();
  });

  for (const how of ["panel", "technical rules"]) it(`signing out while a save is on its way: no error, no look (${how})`, async () => {
    const errors: unknown[] = [];
    const caught = (err: unknown) => void errors.push(err);
    process.on("unhandledRejection", caught);
    await panelFor("projects/");
    if (how === "panel") {
      choose('input[value="me"]');
      held = (url) => url === POD + "projects/.acl";
      app.querySelector<HTMLFormElement>("#access")!.requestSubmit();
    } else {
      app.querySelector<HTMLButtonElement>("#raw-edit")!.click();
      const area = app.querySelector<HTMLTextAreaElement>("#raw-acl")!;
      area.value = acl("./", true);
      area.dispatchEvent(new Event("input"));
      await vi.waitFor(() => expect(app.querySelector("#raw-save:not([disabled])")).not.toBeNull());
      app.querySelector<HTMLButtonElement>("#raw-save")!.click();
      held = (url) => url === POD + "projects/.acl";
      app.querySelector<HTMLButtonElement>("#raw-save")!.click();
    }
    await until(() => waiting.length);
    held = null; // the save alone is held
    forgetPlaces(); // signed out
    await mount(""); // the next account, before the answer
    await reading;
    requests.length = 0;
    await finish();
    process.off("unhandledRejection", caught);
    expect(document.querySelector(".toast")!.textContent).toContain("Saved");
    expect(errors).toEqual([]);
    expect(requests.filter((r) => r.includes("public.md"))).toEqual([]);
    expect(box()!.textContent!.trim()).toBe("");
  });

  it("says that what a named folder holds may be open too", async () => {
    pod[POD + "projects/drafts/.acl"] = { body: acl("./", true, PUBLIC), etag: '"open"' };
    await onlyMe();
    await until(note);
    expect(note()!.textContent).toContain("What is inside a folder named here may be open too.");
  });

  it("nothing found, or access given: silent", async () => {
    delete pod[POD + "projects/public.md.acl"];
    await onlyMe();
    await until(() => requests.some((r) => r.endsWith("public.md.acl")));
    await until(() => !box()!.textContent!.trim());
    pod[POD + "projects/public.md.acl"] = { body: acl("public.md", false, PUBLIC.replace(/<\.\/>/g, "<public.md>").replace(/acl:default[^;]*;/, "")), etag: '"back"' };
    choose('input[value="link"]');
    writes.length = 0;
    await save();
    await settle();
    await settle();
    expect(box()!.textContent!.trim()).toBe("");
  });

  it("says when it could not check everything, and names rules it does not understand", async () => {
    pod[POD + "projects/public.md.acl"] = { body: acl("public.md", false, `<#g> a acl:Authorization; acl:agentGroup <https://x.example/g#us>; acl:accessTo <public.md>; acl:mode acl:Read.`), etag: '"g"' };
    await onlyMe();
    await until(note);
    expect(note()!.textContent).toMatch(/Could not check everything inside projects\/.*does not understand their rules\s*public\.md.*Not everything could be checked\. Something may still be open\./s);
  });

  it("Inherit from parent, and the technical rules, look too", async () => {
    await panelFor("projects/");
    choose('input[value="inherit"]');
    writes.length = 0;
    await save();
    await until(note);
    expect(listed()).toEqual(["public.md"]);

    forgetPlaces();
    pod[POD + "projects/.acl"] = { body: acl("./", true, PUBLIC), etag: '"pub2"' };
    await panelFor("projects/");
    app.querySelector<HTMLButtonElement>("#raw-edit")!.click();
    const area = app.querySelector<HTMLTextAreaElement>("#raw-acl")!;
    area.value = acl("./", true);
    area.dispatchEvent(new Event("input"));
    await vi.waitFor(() => expect(app.querySelector("#raw-save:not([disabled])")).not.toBeNull());
    app.querySelector<HTMLButtonElement>("#raw-save")!.click();
    app.querySelector<HTMLButtonElement>("#raw-save")!.click();
    await until(note);
    expect(listed()).toEqual(["public.md"]);
  });

  it("renaming from the menu looks again", async () => {
    await onlyMe();
    await until(note);
    app.querySelector<HTMLButtonElement>("#drawer-close")!.click();
    menuFor(POD + "projects/public.md");
    app.querySelector<HTMLButtonElement>('[data-change="rename"]')!.click();
    app.querySelector<HTMLInputElement>("#rename-name")!.value = "new.md";
    const { listFolder } = await import("./lib/files");
    pod[POD + "projects/"] = { body: listing(["drafts/", "new.md"]), etag: '"after"' };
    expect((await listFolder(POD + "projects/")).length).toBe(2);
    app.querySelector<HTMLFormElement>("#change-form")!.requestSubmit();
    await vi.waitFor(() => expect(listed()).toEqual(["new.md"]));
  });

  it("an item deleted from its menu is no longer named", async () => {
    await onlyMe();
    await until(note);
    app.querySelector<HTMLButtonElement>("#drawer-close")!.click();
    menuFor(POD + "projects/public.md");
    [...app.querySelectorAll<HTMLButtonElement>("#item-menu button")].find((b) => b.textContent!.trim().startsWith("Delete"))!.click();
    await until(() => app.querySelector("#delete-confirm:not([disabled])"));
    pod[POD + "projects/"] = { body: listing(["drafts/"]), etag: '"less"' };
    app.querySelector<HTMLButtonElement>("#delete-confirm")!.click();
    await until(() => document.querySelector(".toast")?.textContent?.includes("Deleted"));
    await until(() => !box()!.textContent!.trim());
  });
});
