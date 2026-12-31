import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { isDrawn } from "./ui/drawn.fixture";

/**
 * The screen's own logic: which step offers what, and the ORDER of writes —
 * the order is what keeps a half-finished step recoverable. The protocol code
 * underneath is tested in lib/.
 */
const calls: string[] = [];
const WEBID = "https://pod.example/neil/profile/card#me";
const POD = "https://pod.example/neil/";
const COLLECTIVE = {
  configUrl: "https://pod.example/hs/config.ttl",
  layout: "root" as const,
  group: "https://pod.example/hs/config.ttl#hs",
  name: "HyperScope",
  roster: "https://pod.example/hs/membres.ttl",
  inbox: "https://pod.example/hs/inbox/",
  agent: "https://pod.example/hs/agents/agent#me",
  suggestedFolder: "output2/hyperscope/",
  sharing: true as const,
};

let profile = { name: null as string | null, memberOf: [] as string[], delegates: [] as string[], inbox: null as string | null };
let listed: boolean | null = null;
let agentGrants: { webId: string; modes: string[] }[] = [];
let failInbox = false;
let inboxFolderExists = false;
/** Making a folder is refused, as on a pod this account may not write. */
let failFolder = false;
let configStatus: number | null = null;
let runs: typeof COLLECTIVE | null = null;
/** What readRoster returns to this member; null: it refuses (not a member yet). */
let rosterEntries: { webId: string; nick: string | null }[] | null = null;
/** Short names the roster keeps for people no longer listed (a removal). */
let rosterLeft: Record<string, string> = {};
let placesCtx: { loadGroups: () => Promise<unknown> } | null = null;
/** Holds readOwnProfile until opened, to look at the screen while the pods are being read. */
let profileGate: Promise<void> | null = null;
let profileReads = 0;
const places: string[] = [];
/** The signed-in person's own inbox, as readInboxAt parses it. */
let ownInbox: import("./lib/admin").InboxMessage[] = [];
/** Settings: the folder picked per collective IRI. */
let choices: Record<string, string> = {};
/** What the collective collected (lib/news.ts), and the ids this browser has seen. */
let news: import("./lib/news").News = { items: [], unreadable: "absent" };
const seenIds = new Set<string>();
/** What stopPlan reads: the folder's rules and the choices they allow. */
const OUTSIDER = "https://pod.example/ana/profile/card#me";
const shareRules = (agents: { webId: string; modes: string[] }[], pub: string[] = []) => ({ agents, public: pub, authenticated: [] });
let plan: Record<string, unknown> = {};
/** Once stopped: who the folder no longer names, and an item inside still does. */
let stillNamed: { webId: string; modes: string[] }[] | null = null;
/** Why a write of rules is refused; empty when it goes through. */
let rulesRefused = "";
/** Collectives besides COLLECTIVE that loadCollective knows. */
let extraCollectives: import("./lib/collective").Collective[] = [];
/** A membership-only collective (no sc:feature sc:Sharing, solid-kit ADR 006 §7). */
const OPENFAB = {
  configUrl: "https://pod.example/openfab/config.ttl",
  layout: "root" as const,
  group: "https://pod.example/openfab/config.ttl#openfab",
  name: "OpenFab",
  roster: "https://pod.example/openfab/membres.ttl",
  inbox: "https://pod.example/openfab/inbox/",
  sharing: false as const,
};

/** This tab runs another version than the server's (src/version.ts). */
let outdated = false;
vi.mock("./version", () => ({
  change: async (action: () => Promise<unknown>, any = false) => {
    if (outdated && !any) throw new Error("Nothing was changed.");
    return action();
  },
}));
vi.mock("./lib/auth", async () => {
  const { createIdentities } = await import("solid-kit-core");
  return { authFetch: vi.fn(), identities: createIdentities("backoffice:identities"), switchTo: vi.fn(), endAppSession: vi.fn() };
});
vi.mock("./lib/pod", () => ({
  ensureContainer: async (url: string) => {
    if (failFolder) throw new Error(`Could not create ${url} (403).`);
    calls.push(`ensure ${url}`);
  },
  exists: async () => inboxFolderExists,
  describePodError: (err: unknown) => (err instanceof Error ? err.message : String(err)),
  isAuthError: () => false,
}));
vi.mock("./lib/acl", () => ({
  isValidWebId: (v: string) => v.startsWith("https://"),
  getAccess: async () => ({ agents: agentGrants }),
  readAccess: async (url: string) => {
    const agents = !stillNamed ? agentGrants : url.endsWith("/") ? [] : stillNamed;
    return { ...shareRules(agents), unknown: [], inherits: shareRules(agents) };
  },
  FOAF_AGENT: "http://xmlns.com/foaf/0.1/Agent",
  AUTHENTICATED: "http://www.w3.org/ns/auth/acl#AuthenticatedAgent",
  insideAfter: (_now: unknown, next: unknown) => next,
  setAgentAccess: async (url: string, _o: string, agent: string, modes: string[]) =>
    void calls.push(`acl ${url} ${agent} ${modes.join(",")}`),
  setAuthenticatedAccess: async (url: string, _o: string, modes: string[]) =>
    void calls.push(`acl ${url} authenticated ${modes.join(",")}`),
  PRESETS: { read: ["read"], edit: ["read", "append", "write"] },
  presetOf: (modes: string[]) => (modes.join(",") === "read" ? "read" : null),
}));
vi.mock("./lib/sharing", () => ({
  shareFolder: async (url: string, _o: string, _p: string, agent: string) => void calls.push(`acl ${url} ${agent} read`),
  stopSharing: async (url: string, _o: string, agent: string) => void calls.push(`stop ${url} ${agent}`),
  sharedWith: async (_u: string, _o: string, _p: string, agent: string) =>
    agentGrants.some((a) => a.webId === agent && a.modes.includes("read")),
  shareable: () => true,
  shareableFolders: async () => [POD + "notes/", POD + "output2/hyperscope/"],
  stopPlan: async (url: string) => ({ ...plan, folderUrl: url }),
  stopSharingAs: async (p: { folderUrl: string }, _o: string, choice: string) => {
    if (rulesRefused) throw new Error(rulesRefused);
    calls.push(`stop ${p.folderUrl} ${choice}`);
  },
  restoreRules: async (p: { folderUrl: string }) => {
    if (rulesRefused) throw new Error(rulesRefused);
    calls.push(`restore ${p.folderUrl}`);
  },
  addGrants: async (url: string, _o: string, _p: string, grants: { webId: string }[]) =>
    void calls.push(`acl ${url} ${grants.map((g) => g.webId).join(",")} read`),
}));
vi.mock("./lib/shared-folders", () => ({
  readChoices: async () => new Map(Object.entries(choices)),
  chooseFolder: async (_p: string, _o: string, _g: string, folder: string | null, readers: string[]) =>
    void calls.push(`choose ${folder}${readers.length ? ` readable by ${readers.join(",")}` : ""}`),
  choicesUrl: (podUrl: string) => podUrl + "settings/collectives.ttl",
}));
vi.mock("./lib/collective", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/collective")>();
  return {
    ...actual,
    readOwnProfile: async () => {
      profileReads++;
      if (profileGate) await profileGate;
      return profile;
    },
    loadCollective: async (address: string) => {
      if (configStatus !== null) {
        throw Object.assign(new Error(`Could not read ${address} (${configStatus}).`), { status: configStatus, address });
      }
      if (address === COLLECTIVE.configUrl || address === COLLECTIVE.group) return COLLECTIVE;
      const extra = extraCollectives.find((c) => address === c.configUrl || address === c.group);
      if (extra) return extra;
      throw Object.assign(new Error("not a collective"), { address });
    },
    isListed: async () => listed,
    findRunCollective: async () => runs,
    updateOwnProfile: async (_w: string, edit: (t: unknown) => unknown) => {
      calls.push(`profile ${edit.name || "edit"}`);
    },
    sendToInbox: async (inbox: string, turtle: string) => {
      if (failInbox) throw new Error(`The inbox at ${inbox} refused the message (403).`);
      calls.push(`inbox ${turtle.includes("Undo") ? "Undo" : turtle.includes("Announce") ? "Announce" : "Join"}`);
      return null;
    },
  };
});

vi.mock("./lib/admin", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./lib/admin")>()),
  readInbox: async () => [],
  readInboxAt: async () => ownInbox,
  deleteMessage: async (url: string) => void calls.push(`delete ${url}`),
  readMembers: async () => [],
  readRoster: async () => {
    if (!rosterEntries) throw new Error("Could not read the roster (403).");
    return {
      members: rosterEntries,
      nicks: new Map([...rosterEntries.map((e) => [e.webId, e.nick ?? ""] as [string, string]), ...Object.entries(rosterLeft)]),
    };
  },
  readPerson: async (webId: string) => ({
    webId,
    profile: webId === WEBID ? { name: "Neil", memberOf: [], delegates: [], inbox: null } : null,
    problem: null,
  }),
}));

vi.mock("./places", () => ({
  placesFrame: () => `<div id="places"></div>`,
  mountPlaces: async (_el: HTMLElement, route: { path: string }, ctx: { names: Map<string, string>; me?: string | null; signOut?: () => void; loadGroups: () => Promise<unknown> }) => {
    placesCtx = ctx;
    places.push(`mount ${route.path} ${[...ctx.names.values()].join(",")}`);
  },
  showPlaces: async (route: { path: string }) => void places.push(`show ${route.path}`),
  forgetPlaces: () => void places.push("forget"),
}));

vi.mock("./lib/news", () => ({
  loadNews: async () => news,
  unseen: (items: { id: string }[]) => items.filter((i) => !seenIds.has(i.id)),
  markSeen: (ids: string[]) => ids.forEach((id) => seenIds.add(id)),
}));

const { renderMembership } = await import("./onboarding");
const { authFetch } = await import("./lib/auth");
const { captureInvite } = await import("./invite");
const { loadInstance } = await import("./instance");
const tab = (c: { configUrl: string }) => `#/c/${encodeURIComponent(c.configUrl)}`;

/** Arrive through an invitation link, as a newcomer would. */
function invitedTo(address: string): void {
  window.history.replaceState(null, "", `/?collective=${encodeURIComponent(address)}`);
  captureInvite();
  window.history.replaceState(null, "", "/");
}

/** Render the tab the hash names: home by default, `tab(COLLECTIVE)` for a collective's own. */
async function render(hash = "#/"): Promise<HTMLElement> {
  // replaceState, not location.hash: no hashchange, so no second render racing the test.
  window.history.replaceState(null, "", `/${hash}`);
  const app = document.createElement("div");
  document.body.replaceChildren(app);
  await renderMembership(app, WEBID, POD, () => {});
  return app;
}

async function click(app: HTMLElement, selector: string): Promise<void> {
  app.querySelector<HTMLButtonElement>(selector)!.click();
  await new Promise((r) => setTimeout(r, 0));
}

beforeEach(() => {
  calls.length = 0;
  ownInbox = [];
  profile = { name: "Neil", memberOf: [], delegates: [], inbox: null };
  listed = null;
  rosterEntries = [];
  agentGrants = [];
  failInbox = false;
  failFolder = false;
  inboxFolderExists = false;
  configStatus = null;
  runs = null;
  profileGate = null;
  profileReads = 0;
  places.length = 0;
  rosterLeft = {};
  placesCtx = null;
  choices = {};
  news = { items: [], unreadable: "absent" };
  seenIds.clear();
  extraCollectives = [];
  rulesRefused = "";
  stillNamed = null;
  plan = {
    own: true,
    inside: shareRules([{ webId: OUTSIDER, modes: ["read"] }], ["read"]),
    basedOn: '"e1"',
    through: null,
    now: shareRules([{ webId: COLLECTIVE.agent, modes: ["read"] }, { webId: OUTSIDER, modes: ["read"] }], ["read"]),
    options: [
      { choice: "keep", rules: shareRules([{ webId: OUTSIDER, modes: ["read"] }], ["read"]) },
      { choice: "follow", rules: shareRules([]), from: POD },
      { choice: "only", rules: shareRules([]) },
    ],
  };
  sessionStorage.clear();
  invitedTo(COLLECTIVE.configUrl);
});

describe("slice A — the member's side of the handshake", () => {
  it("assumes no collective: without an invitation or a membership, it only offers to look one up", async () => {
    sessionStorage.clear();
    const app = await render("#/c");
    expect(app.querySelector("#join-0")).toBeNull();
    expect(app.textContent).toContain("Join a collective");
    expect(app.querySelector("#find-form")).not.toBeNull();
  });

  it("finds a member's collectives from the org:memberOf in their profile", async () => {
    sessionStorage.clear();
    profile.memberOf = [COLLECTIVE.group, "https://example.org/some-club#org"];
    listed = true;
    const app = await render("#/c");
    const card = app.querySelector<HTMLAnchorElement>(".ccard")!;
    expect(card.getAttribute("href")).toBe(tab(COLLECTIVE));
    expect(card.textContent).toContain("Member");
    expect(card.textContent).toContain("Your folder is not shared with it yet");
    expect(app.textContent).toContain("not managed here");
  });

  it("says who can fix a collective whose description is closed to newcomers", async () => {
    configStatus = 403;
    const app = await render();
    expect(app.textContent).toContain("not open to newcomers yet");
    expect(app.textContent).toContain("Nothing on your side is wrong.");
  });

  it("offers an existing inbox/ the profile does not advertise, instead of a new one", async () => {
    inboxFolderExists = true;
    const app = await render("#/you");
    expect(app.textContent).toContain("Use this inbox");
    await click(app, "#make-inbox");
    expect(calls).toEqual([
      `ensure ${POD}inbox/`,
      `acl ${POD}inbox/ authenticated append`,
      "profile edit",
    ]);
  });

  it("shows the collective an account runs, and never offers it to join itself", async () => {
    runs = COLLECTIVE;
    const app = await render("#/c");
    expect(app.textContent).toContain("You run");
    expect(app.textContent).toContain("0 members · 0 requests");
    expect(app.querySelector("#join-0")).toBeNull();
    expect(app.textContent).not.toContain("Join HyperScope");
    // The invitation to itself is dropped, not kept for later.
    expect(sessionStorage.getItem("solid-backoffice.invite")).toBeNull();
  });

  it("suggests a collective account's own agent, from its config.ttl", async () => {
    runs = COLLECTIVE;
    const app = await render("#/you");
    expect(app.querySelector(`[data-add-agent="${COLLECTIVE.agent}"]`)).not.toBeNull();
    await click(app, `[data-add-agent="${COLLECTIVE.agent}"]`);
    expect(calls).toEqual(["profile edit"]);
  });

  it("says plainly when you belong to no collective", async () => {
    sessionStorage.clear();
    const app = await render("#/c");
    expect(app.textContent).toContain("No collective yet.");
  });

  it("lets a collective belong to another collective", async () => {
    runs = { ...COLLECTIVE, configUrl: "https://pod.example/net/config.ttl", group: "https://pod.example/net/config.ttl#net", name: "Network" };
    const app = await render();
    expect(app.textContent).toContain("You run");
    expect(app.textContent).toContain("Join HyperScope");
  });

  it("shows nobody a \"You run\" section unless their pod holds a config.ttl", async () => {
    const app = await render();
    expect(app.textContent).not.toContain("You run");
  });

  it("confirms a membership the collective already listed, without asking again", async () => {
    profile.inbox = POD + "inbox/";
    listed = true;
    const app = await render();
    expect(app.textContent).toContain("Not joined yet");
    expect(app.textContent).toContain("HyperScope lists you as a member");
    expect(app.querySelector("#join-0")!.textContent).toBe("Confirm membership");
    await click(app, "#join-0");
    expect(calls).toEqual(["profile edit"]);
  });

  it("files a collective you only looked up under Not joined yet", async () => {
    const app = await render();
    const belong = [...app.querySelectorAll("h2.section-title")].map((h) => h.textContent);
    expect(belong).toEqual(["You belong to", "Not joined yet"]);
    expect(app.textContent).toContain("No collective yet.");
  });

  it("shows your profile as your pod holds it on You, marking the lines the steps wrote", async () => {
    profile.inbox = POD + "inbox/";
    const card = `@prefix foaf: <http://xmlns.com/foaf/0.1/>.\n@prefix org: <http://www.w3.org/ns/org#>.\n<#me> a foaf:Person;\n  foaf:name "Neil";\n  org:memberOf <${COLLECTIVE.group}>;\n  <http://www.w3.org/ns/ldp#inbox> <${POD}inbox/>.`;
    vi.mocked(authFetch).mockResolvedValue(new Response(card, { status: 200, headers: { etag: '"c1"', "content-type": "text/turtle" } }));
    const app = await render("#/you");
    expect(app.querySelector("[data-view-title]")!.textContent).toBe("Neil");
    const marks = [...app.querySelectorAll(".src-line.is-marked .src-mark")].map((m) => m.textContent);
    expect(marks).toEqual(["Your name", "Joined HyperScope", "Your inbox"]);
    expect(app.querySelector("pre.source")!.textContent).toContain('foaf:name "Neil"');
    expect(app.querySelector('a[href="#/p/profile/card"]')!.textContent).toBe("Open in Pods");
    expect(app.querySelector("pre.source textarea, pre.source input")).toBeNull();
    vi.mocked(authFetch).mockReset();
  });

  it("gives the two lines to add when the steps wrote to an extended profile the profile does not link", async () => {
    const about = "https://pod.example/neil/profile/about.ttl";
    Object.assign(profile, { unlinked: about });
    const app = await render("#/you");
    const row = [...app.querySelectorAll("details.you-row")].find((d) => d.textContent!.includes("Link your extended profile"))!;
    expect(row.hasAttribute("open")).toBe(true);
    const copy = row.querySelector<HTMLElement>("[data-copy]")!.dataset.copy!;
    expect(copy.split("\n")).toEqual([
      `<${WEBID}> <http://www.w3.org/2000/01/rdf-schema#seeAlso> <${about}> .`,
      `<${WEBID}> <http://xmlns.com/foaf/0.1/isPrimaryTopicOf> <${about}> .`,
    ]);
  });

  it("says why the source could not be read, and keeps the steps", async () => {
    vi.mocked(authFetch).mockResolvedValue(new Response("", { status: 403 }));
    const app = await render("#/you");
    expect(app.querySelector(".you-source .error")!.textContent).toContain("403");
    expect(app.querySelector("#name-form")).not.toBeNull();
    vi.mocked(authFetch).mockReset();
  });

  it("folds finished steps to their title", async () => {
    profile.inbox = POD + "inbox/";
    const app = await render("#/you");
    const inbox = [...app.querySelectorAll("details.you-row")].find((d) => d.textContent!.includes("Your inbox"));
    expect(inbox).toBeTruthy();
    expect(inbox!.hasAttribute("open")).toBe(false);
  });

  it("says an invitation link from a development server works only on this computer", async () => {
    runs = COLLECTIVE;
    const app = await render(tab(COLLECTIVE));
    expect(app.querySelector<HTMLElement>(".run-head [data-copy]")!.dataset.copy).toContain("?collective=");
    expect(app.textContent).toContain("works only on this computer");
  });

  it("sets up a missing inbox on the way to joining: inbox, then profile, then request", async () => {
    const app = await render();
    expect(app.querySelector<HTMLButtonElement>("#join-0")!.disabled).toBe(false);
    expect(app.textContent).toContain("This also sets up your inbox");
    await click(app, "#join-0");
    expect(calls).toEqual([
      `ensure ${POD}inbox/`,
      `acl ${POD}inbox/ authenticated append`,
      "profile edit", // the inbox, named once it is open
      "profile edit", // the membership
      "inbox Join",
    ]);
  });

  it("declares and sends nothing when the inbox cannot be made", async () => {
    failFolder = true;
    const app = await render();
    await click(app, "#join-0");
    expect(app.querySelector<HTMLElement>(".step-error:not([hidden])")!.textContent).toMatch(/Could not create .*inbox\/ \(403\)/);
    expect(calls).toEqual([]);
    expect(app.querySelector<HTMLButtonElement>("#join-0")!.disabled).toBe(false);
  });

  it("sets up a missing inbox when a pending request is sent again", async () => {
    profile.memberOf = [COLLECTIVE.group];
    const app = await render(tab(COLLECTIVE));
    expect(app.textContent).toContain("This also sets up your inbox");
    await click(app, "#resend-0");
    expect(calls).toEqual([`ensure ${POD}inbox/`, `acl ${POD}inbox/ authenticated append`, "profile edit", "inbox Join"]);
  });

  it("creates the inbox, opens it to signed-in agents, and only then advertises it", async () => {
    const app = await render("#/you");
    await click(app, "#make-inbox");
    expect(calls).toEqual([
      `ensure ${POD}inbox/`,
      `acl ${POD}inbox/ authenticated append`,
      "profile edit",
    ]);
  });

  it("joins by declaring in the profile first, then sending the request", async () => {
    profile.inbox = POD + "inbox/";
    const app = await render();
    expect(app.textContent).not.toContain("This also sets up your inbox");
    await click(app, "#join-0");
    expect(calls).toEqual(["profile edit", "inbox Join"]);
  });

  it("shows a failed request in its own step and keeps the screen", async () => {
    profile.inbox = POD + "inbox/";
    failInbox = true;
    const app = await render();
    await click(app, "#join-0");
    const error = app.querySelector<HTMLElement>(".step-error:not([hidden])")!;
    expect(error.textContent).toMatch(/refused the message \(403\)/);
    expect(app.querySelector<HTMLButtonElement>("#join-0")!.disabled).toBe(false);
  });

  it("offers to share only after asking to join", async () => {
    const app = await render();
    expect(app.querySelector("#publish-0")).toBeNull();
  });

  it("shares the suggested folder: the choice, the grant, then the announcement", async () => {
    profile.inbox = POD + "inbox/";
    profile.memberOf = [COLLECTIVE.group];
    listed = true;
    const app = await render(tab(COLLECTIVE));
    expect(app.textContent).toContain("You are a member.");
    expect(app.textContent).toContain("output2/hyperscope/ (suggested by HyperScope)");
    for (const q of ["Who", "What", "Why", "If not"]) expect(app.querySelector(".four-questions")!.textContent).toContain(q);
    await click(app, "#publish-0");
    expect(calls).toEqual([
      `choose ${POD}output2/hyperscope/`,
      `acl ${POD}output2/hyperscope/ ${COLLECTIVE.agent} read`,
      "inbox Announce",
    ]);
  });

  it("shares the folder picked; your agents may read the choice", async () => {
    profile.inbox = POD + "inbox/";
    profile.memberOf = [COLLECTIVE.group];
    profile.delegates = ["https://pod.example/neil/profile/claude#me"];
    listed = true;
    const app = await render(tab(COLLECTIVE));
    const picker = app.querySelector<HTMLSelectElement>("#folder-0")!;
    await vi.waitFor(() => expect(picker.options.length).toBe(3)); // the suggestion once, plus notes/, plus "New folder…"
    expect([...picker.options].map((o) => o.textContent)).toEqual(["output2/hyperscope/ (suggested by HyperScope)", "notes/", "New folder…"]);
    picker.value = POD + "notes/";
    await click(app, "#publish-0");
    expect(calls).toEqual([
      `choose ${POD}notes/ readable by ${profile.delegates[0]}`,
      `acl ${POD}notes/ ${COLLECTIVE.agent} read`,
      "inbox Announce",
    ]);
  });

  it("shows the new folder's name only when New folder is picked, uses it only then, and keeps what was typed", async () => {
    profile.memberOf = [COLLECTIVE.group];
    listed = true;
    const app = await render(tab(COLLECTIVE));
    const picker = app.querySelector<HTMLSelectElement>("#folder-0")!;
    await vi.waitFor(() => expect(picker.options.length).toBe(3));
    const name = app.querySelector<HTMLInputElement>("#new-folder-0")!;
    // As drawn by the stylesheets: the attribute alone hid nothing.
    const asked = () => isDrawn(app.querySelector<HTMLElement>("#new-folder-field-0")!);
    const pick = (value: string) => {
      picker.value = value;
      picker.dispatchEvent(new Event("change"));
    };
    expect(asked()).toBe(false);
    pick("__new__");
    expect(asked()).toBe(true);
    name.value = "garden";
    pick(POD + "notes/");
    expect(asked()).toBe(false);
    pick("__new__");
    expect(asked()).toBe(true);
    expect(name.value).toBe("garden");
    pick(POD + "notes/");
    await click(app, "#publish-0");
    expect(calls[0]).toBe(`choose ${POD}notes/`);
    expect(calls.join()).not.toContain("garden");
  });

  it("takes away what it said about the new folder's name once another folder is picked", async () => {
    profile.memberOf = [COLLECTIVE.group];
    listed = true;
    const app = await render(tab(COLLECTIVE));
    const picker = app.querySelector<HTMLSelectElement>("#folder-0")!;
    await vi.waitFor(() => expect(picker.options.length).toBe(3));
    picker.value = "__new__";
    picker.dispatchEvent(new Event("change"));
    await click(app, "#publish-0");
    const error = picker.closest(".step")!.querySelector<HTMLElement>(".step-error")!;
    expect(error.textContent).toBe("Give the new folder a name without slashes.");
    expect(error.hidden).toBe(false);
    picker.value = POD + "notes/";
    picker.dispatchEvent(new Event("change"));
    expect(error.hidden).toBe(true);
  });

  it("offers no sharing in a membership-only collective: says why, with no button and no agent", async () => {
    sessionStorage.clear();
    extraCollectives = [OPENFAB];
    profile.inbox = POD + "inbox/";
    profile.memberOf = [OPENFAB.group];
    listed = true;
    const list = await render("#/c");
    expect(list.querySelector(".ccard")!.textContent).toContain("Membership only: it collects no shared folders");
    const app = await render(tab(OPENFAB));
    expect(app.textContent).toContain("You are a member.");
    expect(app.textContent).toContain("OpenFab does not collect shared folders");
    expect(app.querySelector("#publish-0")).toBeNull();
    expect(app.querySelector("#folder-0")).toBeNull();
    expect(app.textContent).not.toContain("Its agent");
    expect(app.querySelector("#leave-0")).not.toBeNull();
  });

  it("asks for a folder when a collective that shares suggests none, and writes nothing until then", async () => {
    sessionStorage.clear();
    const { suggestedFolder: _none, ...noSuggestion } = { ...COLLECTIVE, configUrl: OPENFAB.configUrl, group: OPENFAB.group, name: "OpenFab" };
    extraCollectives = [noSuggestion];
    profile.inbox = POD + "inbox/";
    profile.memberOf = [OPENFAB.group];
    listed = true;
    const app = await render(tab(OPENFAB));
    expect(app.textContent).toContain("OpenFab suggests none: any folder of yours will do.");
    await click(app, "#publish-0");
    expect(app.querySelector(".step-error")!.textContent).toBe("Pick a folder first.");
    expect(calls).toEqual([]);
    const picker = app.querySelector<HTMLSelectElement>("#folder-0")!;
    await vi.waitFor(() => expect(picker.options.length).toBe(4)); // plus "New folder…"
    picker.value = POD + "notes/";
    await click(app, "#publish-0");
    expect(calls).toEqual([`choose ${POD}notes/`, `acl ${POD}notes/ ${COLLECTIVE.agent} read`, "inbox Announce"]);
  });

  it("asks what the folder's rules become before stopping; keeps everything else by default", async () => {
    profile.memberOf = [COLLECTIVE.group];
    listed = true;
    choices = { [COLLECTIVE.group]: POD + "notes/" };
    agentGrants = [{ webId: COLLECTIVE.agent, modes: ["read"] }];
    const app = await render(tab(COLLECTIVE));
    expect(app.textContent).toContain("You share notes/ with HyperScope.");
    expect(app.textContent).toContain("does not remove copies already made");
    expect(app.querySelector('a[href="#/p/notes/"]')).not.toBeNull(); // in Pods, signed in: not the raw address
    await click(app, "#unpublish-0");
    expect(calls).toEqual([]); // the first click only asks
    const panel = app.querySelector<HTMLElement>("#stop-panel-0")!;
    expect(panel.hidden).toBe(false);
    const options = [...panel.querySelectorAll<HTMLLabelElement>(".stop-option")].map((l) => l.textContent!.replace(/\s+/g, " ").trim());
    expect(options[0]).toContain("Keep everything else as it is");
    expect(options[1]).toContain("Follow the folder above again");
    expect(options[1]).toContain("Anyone with the link loses access.");
    expect(options[2]).toContain("Only you and your agents");
    await click(app, "#stop-go-0");
    expect(calls).toEqual([`stop ${POD}notes/ keep`, "choose null", "inbox Undo"]); // rules, forget the folder, then tell
  });

  it("says why when the rules cannot be written, and never that it stopped; a refused Undo says so too", async () => {
    profile.memberOf = [COLLECTIVE.group];
    listed = true;
    choices = { [COLLECTIVE.group]: POD + "notes/" };
    agentGrants = [{ webId: COLLECTIVE.agent, modes: ["read"] }];
    document.querySelector(".toast")?.remove();
    const app = await render(tab(COLLECTIVE));
    rulesRefused = "There is no version tag.";
    await click(app, "#unpublish-0");
    await click(app, "#stop-go-0");
    expect(calls).toEqual([]);
    expect(document.querySelector(".toast")).toBeNull();
    const errors = [...app.querySelectorAll<HTMLElement>(".step-error")].filter((e) => !e.hidden);
    expect(errors.map((e) => e.textContent)).toEqual(["There is no version tag."]);

    rulesRefused = "";
    await click(app, "#stop-go-0");
    rulesRefused = "There is no version tag.";
    calls.length = 0;
    document.querySelector<HTMLButtonElement>(".toast-undo")!.click();
    await vi.waitFor(() => expect(document.querySelector(".toast")!.textContent).toContain("Undo did not finish. There is no version tag."));
    expect(calls).toEqual([]);
  });

  it("Undo puts the rules back and shares again, naming no agent as a reader of your choices again", async () => {
    profile.memberOf = [COLLECTIVE.group];
    profile.delegates = [POD + "profile/claude#me"];
    listed = true;
    choices = { [COLLECTIVE.group]: POD + "notes/" };
    agentGrants = [{ webId: COLLECTIVE.agent, modes: ["read"] }];
    const app = await render(tab(COLLECTIVE));
    await click(app, "#unpublish-0");
    await click(app, "#stop-go-0");
    calls.length = 0;
    document.querySelector<HTMLButtonElement>(".toast-undo")!.click();
    await vi.waitFor(() => expect(calls).toEqual([`restore ${POD}notes/`, `choose ${POD}notes/`, "inbox Announce"]));
  });

  it.each(["stop sharing", "leave", "remove an agent"])("Undo of %s in an outdated tab is refused, and says so", async (what) => {
    profile.memberOf = [COLLECTIVE.group];
    profile.delegates = [POD + "profile/claude#me"];
    listed = true;
    choices = { [COLLECTIVE.group]: POD + "notes/" };
    agentGrants = [{ webId: COLLECTIVE.agent, modes: ["read"] }];
    const app = await render(what === "remove an agent" ? "#/you" : tab(COLLECTIVE));
    if (what === "stop sharing") await click(app, "#unpublish-0");
    await click(app, { "stop sharing": "#stop-go-0", leave: "#leave-0", "remove an agent": "[data-remove-agent]" }[what]!);
    calls.length = 0;
    outdated = true;
    try {
      document.querySelector<HTMLButtonElement>(".toast-undo")!.click();
      await vi.waitFor(() => expect(document.querySelector(".toast")?.textContent).toContain("Undo did not finish. Nothing was changed."));
      expect(calls).toEqual([]);
    } finally {
      outdated = false;
    }
  });

  it("a stop done but not checked again is a stop: told, forgotten, and said so; its Undo too", async () => {
    profile.memberOf = [COLLECTIVE.group];
    listed = true;
    choices = { [COLLECTIVE.group]: POD + "notes/" };
    agentGrants = [{ webId: COLLECTIVE.agent, modes: ["read"] }];
    plan.unchecked = true;
    const app = await render(tab(COLLECTIVE));
    await click(app, "#unpublish-0");
    app.querySelector<HTMLInputElement>('input[value="follow"]')!.checked = true;
    await click(app, "#stop-go-0");
    expect(calls).toEqual([`stop ${POD}notes/ follow`, "choose null", "inbox Undo"]);
    const said = () => document.querySelector(".toast")!.textContent;
    expect(said()).toMatch(/no longer shared with HyperScope\..*could not be checked again.*look at who can access/);
    calls.length = 0;
    document.querySelector<HTMLButtonElement>(".toast-undo")!.click();
    await vi.waitFor(() => expect(said()).toMatch(/is shared with HyperScope again\. The folder above could not be checked again/));
    expect(calls).toEqual([`restore ${POD}notes/`, `choose ${POD}notes/`, "inbox Announce"]);
  });

  it("stops the way the person chose; Cancel changes nothing", async () => {
    profile.memberOf = [COLLECTIVE.group];
    listed = true;
    choices = { [COLLECTIVE.group]: POD + "notes/" };
    agentGrants = [{ webId: COLLECTIVE.agent, modes: ["read"] }];
    const app = await render(tab(COLLECTIVE));
    await click(app, "#unpublish-0");
    app.querySelector<HTMLButtonElement>("[data-stop-cancel]")!.click();
    expect(app.querySelector<HTMLElement>("#stop-panel-0")!.hidden).toBe(true);
    expect(calls).toEqual([]);
    await click(app, "#unpublish-0");
    app.querySelector<HTMLInputElement>('input[value="follow"]')!.checked = true;
    await click(app, "#stop-go-0");
    expect(calls).toEqual([`stop ${POD}notes/ follow`, "choose null", "inbox Undo"]);
  });

  it("signing out while the sharing stops: nothing is looked at", async () => {
    profile.memberOf = [COLLECTIVE.group];
    listed = true;
    choices = { [COLLECTIVE.group]: POD + "notes/" };
    agentGrants = [{ webId: COLLECTIVE.agent, modes: ["read"] }];
    vi.mocked(authFetch).mockImplementation(async (url) =>
      String(url) === POD + "notes/"
        ? new Response(`<> <http://www.w3.org/ns/ldp#contains> <plan.md>.`, { headers: { "Content-Type": "text/turtle" } })
        : new Response(null, { status: 404 })
    );
    const app = await render(tab(COLLECTIVE));
    await click(app, "#unpublish-0");
    stillNamed = [{ webId: COLLECTIVE.agent, modes: ["read"] }]; // plan.md, as in the next test
    app.querySelector<HTMLInputElement>('input[value="only"]')!.checked = true;
    const { bindStillOpen, endStillOpen, stillOpenBox } = await import("./still-open-view");
    app.querySelector<HTMLButtonElement>("#stop-go-0")!.click();
    endStillOpen(); // signed out: what forgetPlaces calls, which this file replaces
    await vi.waitFor(() => expect(calls).toContain("inbox Undo"));
    expect(calls).toContain(`stop ${POD}notes/ only`);
    await new Promise((done) => setTimeout(done, 200)); // longer than the next test's look takes
    app.innerHTML = stillOpenBox(COLLECTIVE.configUrl);
    bindStillOpen(() => {});
    expect(app.querySelector("#still-open")!.innerHTML).toBe("");
    vi.mocked(authFetch).mockReset();
  });

  for (const then of ["undo", "open"]) it(`after stopping, says what inside still lets the agent in: ${then}`, async () => {
    profile.memberOf = [COLLECTIVE.group];
    listed = true;
    choices = { [COLLECTIVE.group]: POD + "notes/" };
    agentGrants = [{ webId: COLLECTIVE.agent, modes: ["read"] }];
    vi.mocked(authFetch).mockImplementation(async (url) =>
      String(url) === POD + "notes/"
        ? new Response(`<> <http://www.w3.org/ns/ldp#contains> <plan.md>.`, { headers: { "Content-Type": "text/turtle" } })
        : new Response(null, { status: 404 })
    );
    const app = await render(tab(COLLECTIVE));
    await click(app, "#unpublish-0");
    app.querySelector<HTMLInputElement>('input[value="only"]')!.checked = true;
    // The folder no longer names the agent; plan.md, with rules of its own, does.
    stillNamed = [{ webId: COLLECTIVE.agent, modes: ["read"] }];
    await click(app, "#stop-go-0");
    expect(calls).toEqual([`stop ${POD}notes/ only`, "choose null", "inbox Undo"]);
    await vi.waitFor(() => expect(app.querySelector(".still-open")!.textContent).toMatch(/Still open inside notes\/.*HyperScope's agent can read\s*plan\.md/s));
    if (then === "undo") {
      document.querySelector<HTMLButtonElement>(".toast-undo")!.click();
      await vi.waitFor(() => expect(calls).toContain(`restore ${POD}notes/`));
      await vi.waitFor(() => expect(app.querySelector(".still-open")).toBeNull());
      expect(app.querySelector("#still-open")).not.toBeNull(); // the same page, without it
    } else {
      app.querySelector<HTMLButtonElement>("[data-still]")!.click();
      expect(location.hash).toBe("#/p/notes/");
      const { arriving, forgetStillOpen } = await import("./still-open-view");
      expect(arriving.url).toBe(POD + "notes/plan.md");
      forgetStillOpen();
    }
    vi.mocked(authFetch).mockReset();
  });

  it("says when another collective would lose the folder too", async () => {
    const OTHER = {
      ...COLLECTIVE,
      configUrl: "https://pod.example/mom/config.ttl",
      layout: "root" as const,
      group: "https://pod.example/mom/config.ttl#mom",
      name: "Maps of Making",
      agent: "https://pod.example/mom/agent#me",
      inbox: "https://pod.example/mom/inbox/",
    };
    profile.memberOf = [COLLECTIVE.group, OTHER.group];
    listed = true;
    extraCollectives = [OTHER];
    choices = { [COLLECTIVE.group]: POD + "notes/", [OTHER.group]: POD + "notes/" };
    agentGrants = [{ webId: COLLECTIVE.agent, modes: ["read"] }, { webId: OTHER.agent, modes: ["read"] }];
    plan.options = [
      { choice: "keep", rules: shareRules([{ webId: OTHER.agent, modes: ["read"] }]) },
      { choice: "only", rules: shareRules([]) },
    ];
    const app = await render(tab(COLLECTIVE));
    await click(app, "#unpublish-0");
    const panel = app.querySelector<HTMLElement>("#stop-panel-0")!;
    expect(panel.textContent).toContain("Still shared with Maps of Making.");
    expect(panel.querySelectorAll(".stop-option")[1].textContent).toContain("Maps of Making loses access too.");
  });

  it("a public folder: stopping still stops, and says it stays public", async () => {
    profile.memberOf = [COLLECTIVE.group];
    listed = true;
    choices = { [COLLECTIVE.group]: POD + "shared/MoM/" };
    agentGrants = [{ webId: COLLECTIVE.agent, modes: ["read"] }];
    const app = await render(tab(COLLECTIVE));
    await click(app, "#unpublish-0");
    const keep = app.querySelectorAll(".stop-option")[0].textContent!;
    expect(keep).toContain("It stays public");
    expect(keep).toContain("no longer shared with HyperScope");
    expect(app.querySelector("#stop-panel-0")!.textContent).not.toContain("is not offered");
    await click(app, "#stop-go-0");
    expect(calls).toEqual([`stop ${POD}shared/MoM/ keep`, "choose null", "inbox Undo"]);
  });

  it("says why following the folder above is not offered, when it would let in someone new", async () => {
    profile.memberOf = [COLLECTIVE.group];
    listed = true;
    choices = { [COLLECTIVE.group]: POD + "shared/MoM/" };
    agentGrants = [{ webId: COLLECTIVE.agent, modes: ["read"] }];
    plan.notFollowed = { from: POD + "shared/", why: "opens" };
    const app = await render(tab(COLLECTIVE));
    await click(app, "#unpublish-0");
    expect(app.querySelector(".stop-option")!.textContent).toContain("can still read it.");
    expect(app.querySelector("#stop-panel-0")!.textContent).toMatch(/Following the folder above again \(shared\/\) is not offered: it would let in someone/);
  });

  it("a folder public without what is inside: never says anyone can read it all", async () => {
    profile.memberOf = [COLLECTIVE.group];
    listed = true;
    choices = { [COLLECTIVE.group]: POD + "shared/MoM/" };
    agentGrants = [{ webId: COLLECTIVE.agent, modes: ["read"] }];
    plan.inside = shareRules([]);
    plan.notFollowed = { from: POD, why: "you" };
    const app = await render(tab(COLLECTIVE));
    await click(app, "#unpublish-0");
    const keep = app.querySelector(".stop-option")!.textContent!;
    expect(keep).toContain("can still see the folder's list, not open what is inside.");
    expect(keep).not.toContain("can still read it");
    expect(keep).toMatch(/On the folder only, not on what is inside: .*anyone with the link \(can read\)\./);
    expect(app.querySelector("#stop-panel-0")!.textContent).toMatch(/is not offered: it would leave you without access\./);
  });

  it("shows the collective's refusal from your own inbox, with its reason; asking again drops the old answer first", async () => {
    profile.memberOf = [COLLECTIVE.group];
    profile.inbox = POD + "inbox/";
    listed = null;
    rosterEntries = [];
    ownInbox = [
      { url: POD + "inbox/r1", type: "other", rawType: "https://www.w3.org/ns/activitystreams#Reject", actor: null, object: null,
        target: "https://pod.example/other/config.ttl#x", summary: null, published: null, problem: null }, // another collective's
      { url: POD + "inbox/r2", type: "other", rawType: "https://www.w3.org/ns/activitystreams#Reject", actor: null, object: null,
        target: COLLECTIVE.group, summary: "Nous ne prenons plus de membres cette année.", published: "2026-09-30T10:00:00Z", problem: null },
    ];
    const app = await render(tab(COLLECTIVE));
    expect(app.textContent).toContain("HyperScope refused your request");
    expect(app.textContent).toContain("“Nous ne prenons plus de membres cette année.”");
    expect(app.textContent).not.toContain("Waiting for the collective");
    expect(app.querySelector("#resend-0")!.textContent).toBe("Ask again");
    await click(app, "#resend-0");
    expect(calls).toEqual([`delete ${POD}inbox/r2`, "inbox Join"]);
  });

  it("treats an unreadable roster as pending, not as refused", async () => {
    profile.memberOf = [COLLECTIVE.group];
    listed = null;
  rosterEntries = [];
    const app = await render(tab(COLLECTIVE));
    expect(app.textContent).toContain("Waiting for the collective to accept it.");
    expect(app.querySelector("#resend-0")).not.toBeNull();
  });
});

describe("layout A — tabs", () => {
  const tabLabels = (app: HTMLElement) => [...app.querySelectorAll(".tab")].map((t) => t.querySelector(".tab-label")!.textContent);

  it("has two tabs, Pods then Collectives, whatever you belong to", async () => {
    let app = await render();
    expect(tabLabels(app)).toEqual(["Pods", "Collectives"]);
    profile.memberOf = [COLLECTIVE.group];
    app = await render();
    expect(tabLabels(app)).toEqual(["Pods", "Collectives"]);
  });

  it("lands on Pods, or on Collectives while an invitation waits, and says which in the address", async () => {
    let app = await render();
    expect(window.location.hash).toBe("#/c");
    expect(app.querySelector("#join-0")).not.toBeNull();
    sessionStorage.clear();
    app = await render();
    expect(window.location.hash).toBe("#/p/");
    expect(places).toContain("mount  ");
  });

  it("lands where an open link points: Pods for your own pod, read with your WebID otherwise, once", async () => {
    const opened = (address: string) => {
      window.history.replaceState(null, "", `/?open=${encodeURIComponent(address)}`);
      captureInvite();
      window.history.replaceState(null, "", "/");
    };
    opened(`${POD}output2/hyperscope/`);
    await render();
    expect(window.location.hash).toBe("#/p/output2/hyperscope/"); // before the invitation waiting
    expect(sessionStorage.getItem("solid-backoffice.open")).toBeNull();
    const theirs = "https://pod.example/xavier/shared/";
    opened(theirs);
    await render();
    expect(window.location.hash).toBe(`#/f/${encodeURIComponent(theirs)}`);
    await render();
    expect(window.location.hash).toBe("#/c");
  });

  it("lands on Pods, not on an empty page, when ?open= was not an address", async () => {
    sessionStorage.clear();
    window.history.replaceState(null, "", "/?open=not%20an%20address");
    captureInvite();
    window.history.replaceState(null, "", "/");
    await render();
    expect(window.location.hash).toBe("#/p/");
  });

  it("lands on the collective link that was open before sign-in, once, and not over an invitation", async () => {
    // A member: a link to a collective you do not belong to falls back to Collectives.
    profile.memberOf = [COLLECTIVE.group];
    listed = true;
    const link = `#/c/${encodeURIComponent(COLLECTIVE.configUrl)}/new`;
    const arrive = (hash: string) => {
      window.history.replaceState(null, "", `/${hash}`);
      captureInvite();
      window.history.replaceState(null, "", "/"); // the redirect back: fragment gone
    };
    arrive(link);
    await render();
    expect(window.location.hash).toBe(link);
    expect(sessionStorage.getItem("solid-backoffice.route")).toBeNull();
    await render();
    expect(window.location.hash).toBe("#/p/");
    arrive("#/p/private/"); // not a route worth keeping
    expect(sessionStorage.getItem("solid-backoffice.route")).toBeNull();
    arrive(link);
    invitedTo("https://pod.example/other/config.ttl");
    await render();
    expect(window.location.hash).toBe("#/c");
  });

  it("lands on Pods once the invitation's collective is joined, and forgets the invitation", async () => {
    profile.memberOf = [COLLECTIVE.group];
    listed = true;
    await render();
    expect(window.location.hash).toBe("#/p/");
    expect(sessionStorage.getItem("solid-backoffice.invite")).toBeNull();
  });

  it("puts a dot on the avatar while your name is missing, not for a missing inbox", async () => {
    profile.name = null;
    let app = await render("#/c");
    expect(app.querySelector(".avatar-dot")).not.toBeNull();
    expect(app.querySelector(".account-pop")!.textContent).toContain("1 to do");
    profile.name = "Neil";
    app = await render("#/c");
    expect(app.querySelector(".avatar-dot")).toBeNull();
  });

  it("keeps sharing and leaving on the collective, joining on the list", async () => {
    profile.inbox = POD + "inbox/";
    profile.memberOf = [COLLECTIVE.group];
    listed = true;
    const home = await render("#/c");
    expect(home.querySelector("#publish-0")).toBeNull();
    expect(home.querySelector(`a[href="${tab(COLLECTIVE)}"]`)).not.toBeNull();
    const member = await render(tab(COLLECTIVE));
    expect(member.querySelector("[data-view-title]")!.textContent).toBe("HyperScope");
    expect(member.querySelector("#publish-0")).not.toBeNull();
    expect(member.querySelector("#leave-0")).not.toBeNull();
  });

  it("shows a member the roster, marking them, and the collective's agent", async () => {
    profile.memberOf = [COLLECTIVE.group];
    listed = true;
    const AMINA = "https://pod.example/amina/profile/card#me";
    rosterEntries = [{ webId: WEBID, nick: "neil" }, { webId: AMINA, nick: "amina" }];
    const app = await render(tab(COLLECTIVE));
    const roster = [...app.querySelectorAll(".roster li strong")].map((s) => s.textContent!.trim());
    expect(roster).toEqual(["Neil (you)", "amina"]);
    expect(app.textContent).toContain("Its roster lists you as neil.");
    expect(app.textContent).toContain(COLLECTIVE.agent);
  });

  it("tells someone who has asked that the roster opens once accepted, never that they were refused", async () => {
    profile.memberOf = [COLLECTIVE.group];
    listed = null;
    rosterEntries = null;
    const app = await render(tab(COLLECTIVE));
    expect(app.querySelector(".roster")).toBeNull();
    expect(app.textContent).toContain("once HyperScope accepts you");
    expect(app.textContent).not.toMatch(/refused/i);
  });

  it("says so when a member looks up a collective they already belong to", async () => {
    sessionStorage.clear();
    profile.memberOf = [COLLECTIVE.group];
    listed = true;
    const app = await render("#/c");
    const input = app.querySelector<HTMLInputElement>("#find-form input[name=address]")!;
    input.value = `https://backoffice.example/?collective=${COLLECTIVE.configUrl}`;
    app.querySelector<HTMLFormElement>("#find-form")!.requestSubmit();
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
    expect(document.body.textContent).toContain("You already belong to HyperScope.");
    expect(sessionStorage.getItem("solid-backoffice.invite")).toBeNull();
  });

  it("goes back to Collectives when the collective is not one you belong to", async () => {
    const app = await render(tab(COLLECTIVE));
    expect(window.location.hash).toBe("#/c");
    expect(app.querySelector("#join-0")).not.toBeNull();
  });

  it("opens the collective you run inside Collectives, with the way back", async () => {
    runs = COLLECTIVE;
    const list = await render("#/c");
    expect(list.querySelector(`a[href="${tab(COLLECTIVE)}"]`)).not.toBeNull();
    const own = await render(tab(COLLECTIVE));
    expect(own.textContent).toContain("Requests");
    expect(own.textContent).toContain("Members");
    expect(own.querySelector(".crumbs")!.textContent!.replace(/\s+/g, " ").trim()).toBe("Collectives / HyperScope");
    expect(own.querySelector('.tab[aria-current="page"]')!.textContent).toContain("Collectives");
  });
});

describe("joining by name — the instance's directory", () => {
  const HS = { id: "network_hs", name: "HyperScope", description: "Research", collective: COLLECTIVE.configUrl };
  const setDirectory = (directory: string | null) =>
    loadInstance((async () => new Response(JSON.stringify({ directory }))) as unknown as typeof fetch);
  const asked = vi.fn(async (_url: string, _init?: RequestInit): Promise<Response> => found(HS));
  const found = (...collectives: unknown[]) => new Response(JSON.stringify({ collectives }));
  const settle = async () => {
    for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
  };
  const field = (app: HTMLElement) => app.querySelector<HTMLInputElement>("#address")!;
  const submit = (app: HTMLElement) => app.querySelector<HTMLButtonElement>("#find-form button")!;
  const errorOf = (app: HTMLElement) => app.querySelector<HTMLElement>(".join-row .step-error")!;
  const picks = (app: HTMLElement) => [...app.querySelectorAll<HTMLButtonElement>("#find-results [data-pick]")];
  async function look(app: HTMLElement, text: string): Promise<void> {
    field(app).value = text;
    submit(app).click();
    await settle();
  }

  beforeEach(async () => {
    sessionStorage.clear();
    asked.mockReset();
    asked.mockImplementation(async () => found(HS));
    vi.stubGlobal("fetch", asked);
    await setDirectory("https://map.example/");
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    await setDirectory(null);
  });

  it("promises no name, and asks nobody, without a directory", async () => {
    await setDirectory(null);
    const app = await render("#/c");
    expect(field(app).type).toBe("url");
    expect(app.querySelector(".join-row")!.textContent).not.toMatch(/name/i);
    field(app).value = "vulca";
    app.querySelector("#find-form")!.dispatchEvent(new Event("submit", { cancelable: true }));
    await settle();
    expect(errorOf(app).textContent).toContain("starts with https://");
    expect(asked).not.toHaveBeenCalled();
  });

  it("asks on submit only, shows even a single match, and joins nothing until asked to", async () => {
    const app = await render("#/c");
    field(app).value = "hyper";
    field(app).dispatchEvent(new Event("input"));
    await settle();
    expect(asked).not.toHaveBeenCalled();
    submit(app).click();
    await settle();
    expect(asked).toHaveBeenCalledTimes(1);
    expect(asked.mock.calls[0][0]).toBe("https://map.example/api/collectives?q=hyper");
    const results = app.querySelector("#find-results")!;
    expect(results.textContent).toContain("HyperScope");
    expect(results.textContent).toContain("Research");
    expect(results.textContent).toContain("pod.example");
    expect(document.activeElement).toBe(results.querySelector("h3"));
    expect(app.querySelector("#join-0")).toBeNull();
    picks(app)[0].click();
    await settle();
    expect(app.querySelector("#join-0")).not.toBeNull();
    expect(sessionStorage.getItem("solid-backoffice.invite")).toBe(COLLECTIVE.configUrl);
    expect(calls).toEqual([]);
  });

  it("opens an invitation link without asking the directory", async () => {
    const app = await render("#/c");
    await look(app, `https://backoffice.example/?collective=${COLLECTIVE.configUrl}`);
    expect(app.querySelector("#join-0")).not.toBeNull();
    expect(asked).not.toHaveBeenCalled();
  });

  it("takes only the very place a map link shows", async () => {
    const app = await render("#/c");
    asked.mockImplementation(async () => found({ ...HS, id: "network_other" }, HS));
    await look(app, "https://map.example/?space=network_hs");
    expect(asked.mock.calls[0][0]).toBe("https://map.example/api/collectives?q=network_hs");
    expect(picks(app)).toHaveLength(1);
    await look(app, "https://map.example/?space=hs");
    expect(picks(app)).toHaveLength(0);
    expect(errorOf(app).textContent).toContain("is not a collective you can ask to join");
  });

  it("says what went wrong, each its own way, and lets the person try again", async () => {
    const app = await render("#/c");
    const says = async (text: string, reply: () => Promise<Response>, words: string) => {
      asked.mockImplementation(reply);
      await look(app, text);
      expect(errorOf(app).hidden).toBe(false);
      expect(errorOf(app).textContent).toContain(words);
      expect(errorOf(app).textContent).toContain("invitation link");
      expect(submit(app).disabled).toBe(false);
      expect(field(app).readOnly).toBe(false);
      expect(document.activeElement).toBe(field(app));
    };
    await says("nope", async () => found(), "knows no collective called “nope”");
    await says("nope", async () => { throw new TypeError("Failed to fetch"); }, "could not be reached");
    await says("nope", async () => new Response("<html>"), "cannot be used");
    asked.mockClear();
    await says("n", async () => found(HS), "at least two letters");
    expect(asked).not.toHaveBeenCalled();
  });

  it("escapes what the directory says", async () => {
    const app = await render("#/c");
    asked.mockImplementation(async () => found({ ...HS, name: "<img src=x>", description: "<script>1</script>" }));
    await look(app, "hyper");
    const results = app.querySelector("#find-results")!;
    expect(results.querySelector("img, script")).toBeNull();
    expect(results.textContent).toContain("<img src=x>");
  });

  it("takes one question at a time, and drops results once the text changes", async () => {
    const app = await render("#/c");
    let answerNow!: (r: Response) => void;
    asked.mockImplementation(() => new Promise((r) => (answerNow = r)));
    await look(app, "hyper");
    expect(submit(app).disabled).toBe(true);
    expect(field(app).readOnly).toBe(true);
    submit(app).click();
    await settle();
    expect(asked).toHaveBeenCalledTimes(1);
    answerNow(found(HS));
    await settle();
    expect(picks(app)).toHaveLength(1);
    expect(submit(app).disabled).toBe(false);
    field(app).dispatchEvent(new Event("input"));
    expect(picks(app)).toHaveLength(0);
  });

  it("keeps the other matches when the one picked cannot be opened", async () => {
    const app = await render("#/c");
    asked.mockImplementation(async () => found({ ...HS, name: "Gone", collective: "https://pod.example/gone/collective.ttl" }, HS));
    await look(app, "hyper");
    picks(app)[0].click();
    await settle();
    expect(errorOf(app).textContent).toContain("not a collective");
    expect(picks(app).map((b) => b.disabled)).toEqual([false, false]);
    picks(app)[1].click();
    await settle();
    expect(app.querySelector("#join-0")).not.toBeNull();
  });
});

describe("J1 — a new account comes back from the provider", () => {
  const newcomer = (webId: string) =>
    sessionStorage.setItem("solid-backoffice.newcomer", JSON.stringify({ webId, name: "Neil Armstrong" }));

  it("gets its inbox (in the button's order) and its name, once", async () => {
    profile.name = null;
    newcomer(WEBID);
    const app = await render();
    expect(calls).toEqual([`ensure ${POD}inbox/`, `acl ${POD}inbox/ authenticated append`, "profile edit", "profile edit"]);
    expect(sessionStorage.getItem("solid-backoffice.newcomer")).toBeNull();
    expect(app.querySelector("#join-0")).not.toBeNull();
    calls.length = 0;
    await render();
    expect(calls).toEqual([]);
  });

  it("writes nothing for a record left by another account", async () => {
    newcomer("https://pod.example/someone-else/profile/card#me");
    await render();
    expect(calls).toEqual([]);
    expect(sessionStorage.getItem("solid-backoffice.newcomer")).not.toBeNull();
  });
});

describe("L5 — switching tabs", () => {
  /** A read the test lets through when it chooses. */
  function holdReads(): () => void {
    let open!: () => void;
    profileGate = new Promise((r) => (open = r));
    return () => {
      profileGate = null;
      open();
    };
  }

  it("draws the tab from the last load at once, then what the pods say now", async () => {
    sessionStorage.clear();
    profile = { ...profile, name: "Neil" };
    const app = await render("#/c");
    expect(app.querySelector(".app-shell")!.textContent).toContain("Neil");

    profile = { ...profile, name: "Neil Armstrong" };
    const release = holdReads();
    const switching = renderMembership(app, WEBID, POD, () => {}, true);
    await new Promise((r) => setTimeout(r, 0));
    expect(app.textContent).not.toContain("Neil Armstrong");
    expect(app.querySelector(".app-shell")).not.toBeNull();

    release();
    await switching;
    expect(app.textContent).toContain("Neil Armstrong");
  });

  it("never redraws under someone typing", async () => {
    sessionStorage.clear();
    const app = await render("#/c");

    profile = { ...profile, name: "Someone else" };
    const release = holdReads();
    const switching = renderMembership(app, WEBID, POD, () => {}, true);
    await new Promise((r) => setTimeout(r, 0));
    const field = app.querySelector<HTMLInputElement>("#address")!;
    field.value = "https://pod.example/other/config.ttl";

    release();
    await switching;
    expect(app.querySelector("#address")).toBe(field);
    expect(field.value).toBe("https://pod.example/other/config.ttl");
  });

  it("reads the pods before drawing when it is not a tab switch", async () => {
    sessionStorage.clear();
    const app = await render();
    profile = { ...profile, name: "Changed by a button" };
    const release = holdReads();
    const after = renderMembership(app, WEBID, POD, () => {});
    await new Promise((r) => setTimeout(r, 0));
    release();
    await after;
    expect(app.textContent).toContain("Changed by a button");
  });
});

describe("C1 — Places inside the shell", () => {
  it("mounts Places in its own frame, with names for the agents it knows", async () => {
    profile = { ...profile, memberOf: [COLLECTIVE.group] };
    listed = true;
    const app = await render("#/p/");
    expect(places).toEqual(["mount  HyperScope's agent"]);
    expect(app.querySelector('.tab[aria-current="page"]')!.textContent).toContain("Pods");
  });

  it("moves between folders without reading the collectives again", async () => {
    const app = await render("#/p/");
    const reads = profileReads;
    window.history.replaceState(null, "", "/#/p/projects/");
    await renderMembership(app, WEBID, POD, () => {}, true);
    expect(places.at(-1)).toBe("show projects/");
    expect(profileReads).toBe(reads);
  });

  it("forgets what Places read at sign-out", async () => {
    const app = await render("#/p/");
    app.querySelector<HTMLButtonElement>('solid-account [data-action="signout"]')!.click();
    expect(places).toContain("forget");
  });
});

describe("C2 — the members the permissions panel offers", () => {
  it("offers a collective's members one by one, and knows who left", async () => {
    profile = { ...profile, memberOf: [COLLECTIVE.group] };
    listed = true;
    rosterEntries = [{ webId: "https://pod.example/amina/profile/card#me", nick: "amina" }];
    rosterLeft = { "https://pod.example/ines/profile/card#me": "ines" };
    await render("#/p/");
    expect(await placesCtx!.loadGroups()).toEqual([
      {
        name: "HyperScope",
        agent: COLLECTIVE.agent,
        members: [{ webId: "https://pod.example/amina/profile/card#me", label: "amina" }],
        left: [{ webId: "https://pod.example/ines/profile/card#me", label: "ines" }],
      },
    ]);
  });

  it("offers nothing from a roster it cannot read", async () => {
    profile = { ...profile, memberOf: [COLLECTIVE.group] };
    listed = true;
    await render("#/p/");
    rosterEntries = null;
    expect(await placesCtx!.loadGroups()).toEqual([]);
  });
});

describe("the New view: what a collective collected lately", () => {
  const item = (n: number) => ({
    id: `https://pod.example/hs/snapshots/ana/notes/2026-12-1${n}T1000/`,
    kind: "file" as const,
    title: `Note ${n}`,
    author: OUTSIDER,
    authorLabel: "ana",
    when: `2026-12-1${n}T10:00:00Z`,
    status: "pulled",
    snapshotUrl: `https://pod.example/hs/snapshots/ana/notes/2026-12-1${n}T1000/note-${n}.md`,
    sourceUrl: `https://pod.example/ana/notes/note-${n}.md`,
  });
  const member = () => {
    profile.inbox = POD + "inbox/";
    profile.memberOf = [COLLECTIVE.group];
    listed = true;
    rosterEntries = [{ webId: WEBID, nick: "neil" }];
  };

  it("shows a member three unseen items at most, with a pill on its card and a dot on the tab", async () => {
    member();
    news = { items: [item(4), item(3), item(2), item(1)], unreadable: null };
    const app = await render(tab(COLLECTIVE));
    expect(app.querySelectorAll("[data-news] .news-item").length).toBe(3);
    expect(app.querySelector(".news-all")!.getAttribute("href")).toBe(`${tab(COLLECTIVE)}/new`);
    expect(app.querySelector(".tab-dot")).not.toBeNull();
    const list = await render("#/c");
    expect(list.querySelector(".ccard")!.textContent).toContain("4 new");
  });

  it("lists everything at #/c/<address>/new; opening one and Mark all as seen mark them seen", async () => {
    member();
    news = { items: [item(2), item(1)], unreadable: null };
    const app = await render(`${tab(COLLECTIVE)}/new`);
    expect(app.querySelector("h1")!.textContent).toBe("New");
    expect(app.querySelectorAll(".news-item.is-new").length).toBe(2);
    const first = app.querySelector<HTMLAnchorElement>(".news-title")!;
    first.addEventListener("click", (e) => e.preventDefault()); // stay on the page: the followed view is Places'
    first.click();
    expect([...seenIds]).toEqual([item(2).id]);
    await click(app, "#news-seen-all");
    await vi.waitFor(() => expect(app.querySelectorAll(".news-item.is-new").length).toBe(0));
    expect(seenIds.size).toBe(2);
    expect(app.querySelector(".tab-dot")).toBeNull();
  });

  it("says in one line that a member cannot read what it collected, without an error box", async () => {
    member();
    news = { items: [], unreadable: "forbidden" };
    const app = await render(tab(COLLECTIVE));
    expect(app.textContent).toContain("You cannot read what this collective collected.");
    expect(app.querySelector(".error-state")).toBeNull();
  });

  it("sends someone not accepted yet from /new to the collective itself", async () => {
    profile.inbox = POD + "inbox/";
    profile.memberOf = [COLLECTIVE.group];
    listed = false;
    rosterEntries = null;
    news = { items: [item(1)], unreadable: null };
    const app = await render(`${tab(COLLECTIVE)}/new`);
    expect(window.location.hash).toBe(tab(COLLECTIVE));
    expect(app.querySelector("[data-news]")).toBeNull();
  });
});
