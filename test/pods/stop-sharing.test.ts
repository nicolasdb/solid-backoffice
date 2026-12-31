/**
 * Stopping a share never opens anything: for each choice it offers, and its
 * Undo, who can really read and write the folder and what is inside, before
 * and after, asked of the server by each reader (docs/explanation/sharing.md).
 */
import { describe, it, expect, vi, inject, beforeAll, beforeEach } from "vitest";
import { signIn } from "./accounts";
import { current } from "./as";

vi.mock("../../src/lib/auth", () => ({
  authFetch: (input: RequestInfo | URL, init?: RequestInit) => current.fetch(input, init),
}));

const { forgetAclLocations, getAccess, setAgentAccess, setAuthenticatedAccess, setPublicAccess } = await import("../../src/lib/acl");
const { forgetReads } = await import("../../src/lib/read");
const { move } = await import("../../src/lib/move");
const { restoreRules, shareFolder, stopPlan, stopSharing, stopSharingAs } = await import("../../src/lib/sharing");
const { setFolderAccess } = await import("../../src/lib/agents");
const { runPlan } = await import("../../src/lib/setup");
const { grantMemberRead } = await import("../../src/lib/admin");
const { addRead } = await import("../../src/lib/relayout");
const { sharedWith } = await import("../../src/lib/sharing");
const { addPerson, loadDraft, saveDraft } = await import("../../src/access-panel");

const cast = inject("cast");
const { webId: owner, pod } = cast.amina;
const agent = cast.hsagent.webId;
const mine = cast.ines.webId; // stands in for Amina's own agent
const ana = cast.outsider.webId; // a person she names

const readers: Record<string, typeof fetch> = { "signed out": (...a) => fetch(...a) };

beforeAll(async () => {
  const as = async (role: keyof typeof cast) => {
    const session = await signIn(inject("base"), cast[role]);
    return session.fetch.bind(session) as typeof fetch;
  };
  current.fetch = await as("amina");
  readers["anyone signed in"] = await as("network");
  readers["the agent"] = await as("hsagent");
  readers["her own agent"] = await as("ines");
  readers["a person"] = await as("outsider");
});

beforeEach(() => {
  forgetReads();
  forgetAclLocations();
});

type Where = "here" | "inside" | "both";
type Grant = [who: string, modes: string, where: Where];
const PUBLIC = "acl:agentClass <http://xmlns.com/foaf/0.1/Agent>";
const SIGNED_IN = "acl:agentClass acl:AuthenticatedAgent";
const named = (webId: string) => `acl:agent <${webId}>`;

const acl = (grants: Grant[]) =>
  [
    "@prefix acl: <http://www.w3.org/ns/auth/acl#>.",
    ...([[named(owner), "Read Write Control", "both"], ...grants] as Grant[]).map(([who, modes, where], i) => {
      const on = [where !== "inside" && "acl:accessTo <./>", where !== "here" && "acl:default <./>"].filter(Boolean).join("; ");
      return `<#g${i}> a acl:Authorization; ${who}; ${on}; acl:mode ${modes.split(" ").map((m) => "acl:" + m).join(", ")}.`;
    }),
  ].join("\n");

async function put(url: string, body: string, type = "text/turtle"): Promise<void> {
  const res = await current.fetch(url, { method: "PUT", headers: { "Content-Type": type }, body });
  if (!res.ok) throw new Error(`PUT ${url}: ${res.status}`);
}

/** What each reader can really do: "a person: read a.md". */
async function open(folder: string): Promise<string[]> {
  const found: string[] = [];
  const text = { "Content-Type": "text/plain" };
  for (const [who, as] of Object.entries(readers)) {
    const can = async (what: string, url: string, init?: RequestInit) => {
      const res = await as(url, init);
      await res.arrayBuffer();
      if (res.ok) found.push(`${who}: ${what}`);
      else if (res.status !== 401 && res.status !== 403) throw new Error(`${who}, ${what}: ${res.status}`);
      return res;
    };
    await can("read the folder", folder);
    await can("read a.md", folder + "a.md");
    await can("read sub/b.md", folder + "sub/b.md");
    await can("write a.md", folder + "a.md", { method: "PUT", headers: text, body: "a" });
    for (const [where, url] of [["the folder", folder], ["sub/", folder + "sub/"]]) {
      const added = await can(`add to ${where}`, url, { method: "POST", headers: text, body: "x" });
      if (added.ok) await current.fetch(added.headers.get("location")!, { method: "DELETE" });
    }
  }
  return found;
}

let count = 0;
/** A folder with a file and a folder inside; `above` gives the folder over it rules of its own. */
async function make(own: Grant[] | null, above?: Grant[]): Promise<string> {
  const parent = `${pod}stop-${++count}/`;
  const folder = parent + "notes/";
  await put(folder + "a.md", "a", "text/plain");
  await put(folder + "sub/b.md", "b", "text/plain");
  if (above) await put(parent + ".acl", acl(above));
  if (own) await put(folder + ".acl", acl(own));
  return folder;
}

const SHARED: Grant = [named(agent), "Read", "both"];
const own: Record<string, Grant[]> = {
  "anyone, the folder only": [SHARED, [PUBLIC, "Read", "here"]],
  "anyone, everything": [SHARED, [PUBLIC, "Read", "both"]],
  "signed in, the folder only": [SHARED, [SIGNED_IN, "Read", "here"]],
  "a person, the folder only": [SHARED, [named(ana), "Read Write", "here"]],
  "her own agent, the folder only": [SHARED, [named(mine), "Read Append Write", "here"], [PUBLIC, "Append", "here"]],
  "a person: writes the folder, only reads inside": [SHARED, [named(ana), "Read", "both"], [named(ana), "Write", "here"]],
  "anyone adds to the folder, only reads inside": [SHARED, [PUBLIC, "Read", "both"], [PUBLIC, "Append", "here"]],
  "the agent, the folder only, beside a person": [[named(agent), "Read", "here"], [named(ana), "Read", "here"]],
};

describe("stopping a share opens nothing", () => {
  for (const [name, grants] of Object.entries(own)) {
    for (const choice of ["keep", "follow", "only"] as const) {
      it(`${name}: ${choice}, then Undo`, async () => {
        const folder = await make(grants);
        const before = await open(folder);
        const plan = await stopPlan(folder, owner, pod, agent, [mine]);
        if (!plan.options.some((o) => o.choice === choice)) return;
        const left = await stopSharingAs(plan, owner, choice);
        const after = await open(folder);
        expect(after.filter((a) => !before.includes(a))).toEqual([]);
        if (choice === "keep") {
          const others = (list: string[]) => list.filter((a) => !a.startsWith("the agent"));
          expect(others(after)).toEqual(others(before));
        }
        await restoreRules(plan, owner, left);
        expect(await open(folder)).toEqual(before);
      });
    }
  }

  it("rules copied down from the folder above: only what it passes on", async () => {
    const folder = await make(null, [[PUBLIC, "Read", "here"], [named(ana), "Read", "both"], [named(ana), "Write", "here"], [SIGNED_IN, "Read", "here"]]);
    const before = await open(folder);
    expect(before).toEqual(["a person: read the folder", "a person: read a.md", "a person: read sub/b.md"]);
    await shareFolder(folder, owner, pod, agent, []);
    const shared = await open(folder);
    expect(shared.filter((a) => !a.startsWith("the agent"))).toEqual(before);
    for (const choice of ["keep", "follow", "only"] as const) {
      const plan = await stopPlan(folder, owner, pod, agent, []);
      const left = await stopSharingAs(plan, owner, choice);
      expect((await open(folder)).filter((a) => !before.includes(a)), choice).toEqual([]);
      await restoreRules(plan, owner, left);
      expect(await open(folder), `Undo of ${choice}`).toEqual(shared);
    }
  });

  it.each<[string, Grant[], Grant[]]>([
    ["anyone", [SHARED], [[PUBLIC, "Read", "both"]]],
    ["a person who only opens the folder", [SHARED, [named(ana), "Read", "here"]], [[named(ana), "Read", "both"]]],
    ["signed in, where a person was named", [SHARED, [named(ana), "Read", "both"]], [[SIGNED_IN, "Read", "both"]]],
  ])("does not offer to follow a folder above that lets in more: %s", async (_name, grants, above) => {
    const folder = await make(grants, above);
    const plan = await stopPlan(folder, owner, pod, agent, []);
    expect(plan.options.map((o) => o.choice)).not.toContain("follow");
  });

  it("follows a folder above that lets in nobody new, a person who came in as anyone included", async () => {
    const folder = await make([SHARED, [PUBLIC, "Read", "both"]], [[named(ana), "Read", "both"], [SIGNED_IN, "Read", "both"]]);
    const before = await open(folder);
    const plan = await stopPlan(folder, owner, pod, agent, []);
    await stopSharingAs(plan, owner, "follow");
    expect((await open(folder)).filter((a) => !before.includes(a))).toEqual([]);
  });

  it("refuses what it cannot write back, a grant that only reaches what is inside", async () => {
    const folder = await make([SHARED, [named(ana), "Read", "here"], [named(ana), "Write", "inside"]]);
    const before = await open(folder);
    const plan = await stopPlan(folder, owner, pod, agent, []);
    for (const choice of ["keep", "only"] as const) await expect(stopSharingAs(plan, owner, choice)).rejects.toThrow(/does not understand/);
    expect(await open(folder)).toEqual(before);
  });

  it("a folder that moves keeps its closed files closed", async () => {
    const folder = await make([[PUBLIC, "Read", "here"], [named(ana), "Read", "both"], [named(ana), "Write", "here"]]);
    const before = await open(folder);
    const to = folder.replace(/notes\/$/, "moved/");
    await move(folder, to, owner, pod);
    expect(await open(to)).toEqual(before);
  });
});

describe("Undo takes back only the stop", () => {
  const SINCE = { status: 412, message: expect.stringMatching(/changed after you stopped sharing/) };
  const PERSON: Grant = [named(ana), "Read Write", "both"];

  it.each(["keep", "follow"] as const)("a person removed after the stop stays out: %s", async (choice) => {
    const above = [PERSON];
    const folder = await make([SHARED, PERSON], above);
    const parent = new URL("../", folder).href;
    const plan = await stopPlan(folder, owner, pod, agent, []);
    const left = await stopSharingAs(plan, owner, choice);
    expect((await open(folder)).some((a) => a.startsWith("a person"))).toBe(true);
    // Removed where the rules now are: on the folder, or above it.
    await setAgentAccess(choice === "keep" ? folder : parent, owner, ana, []);
    expect(await open(folder)).toEqual([]);
    await expect(restoreRules(plan, owner, left)).rejects.toMatchObject(SINCE);
    expect(await open(folder)).toEqual([]);
  });

  it("a person removed while Undo is at work stays out", async () => {
    const folder = await make([SHARED, PERSON]);
    const plan = await stopPlan(folder, owner, pod, agent, []);
    const left = await stopSharingAs(plan, owner, "keep");
    const signedIn = current.fetch;
    current.fetch = async (input, init) => {
      if (init?.method === "PUT") {
        current.fetch = signedIn;
        await setAgentAccess(folder, owner, ana, []);
      }
      return signedIn(input, init);
    };
    try {
      await expect(restoreRules(plan, owner, left)).rejects.toMatchObject(SINCE);
    } finally {
      current.fetch = signedIn;
    }
    expect(await open(folder)).toEqual([]);
  });

  it("a person removed above stays out, though anyone may still read there", async () => {
    const folder = await make([SHARED, [PUBLIC, "Read", "both"], PERSON], [[PUBLIC, "Read", "both"], [named(ana), "Read", "both"]]);
    const plan = await stopPlan(folder, owner, pod, agent, []);
    const left = await stopSharingAs(plan, owner, "follow");
    await setAgentAccess(new URL("../", folder).href, owner, ana, []);
    const after = await open(folder);
    await expect(restoreRules(plan, owner, left)).rejects.toMatchObject(SINCE);
    expect(await open(folder)).toEqual(after);
  });

  /** Runs `change` once, just before the write `method` of the folder's own rules reaches the server. */
  const before = (method: string, folder: string, change: () => Promise<unknown>) => {
    const signedIn = current.fetch;
    current.fetch = async (input, init) => {
      if (init?.method === method && String(input) === folder + ".acl") {
        current.fetch = signedIn;
        await change();
      }
      return signedIn(input, init);
    };
  };

  it("a person removed above while Undo is at work stays out", async () => {
    const folder = await make([SHARED, PERSON], [PERSON]);
    const plan = await stopPlan(folder, owner, pod, agent, []);
    const left = await stopSharingAs(plan, owner, "follow");
    before("PUT", folder, () => setAgentAccess(new URL("../", folder).href, owner, ana, []));
    await expect(restoreRules(plan, owner, left)).rejects.toMatchObject(SINCE);
    expect(await open(folder)).toEqual([]);
  });

  it("a stop and its Undo stand when the folder above cannot be read again", async () => {
    const folder = await make([SHARED, PERSON], [PERSON]);
    const above = new URL("../", folder).href + ".acl";
    const was = await open(folder);
    const signedIn = current.fetch;
    /** From the write of the folder's own rules on, the rules above answer 503. */
    const failAfter = (method: string) => {
      let failing = false;
      current.fetch = async (input, init) => {
        if (failing && String(input) === above) return new Response("", { status: 503 });
        failing ||= init?.method === method && String(input) === folder + ".acl";
        return signedIn(input, init);
      };
    };
    const plan = await stopPlan(folder, owner, pod, agent, []);
    try {
      failAfter("DELETE");
      const left = await stopSharingAs(plan, owner, "follow");
      expect(plan.unchecked).toBe(true);
      current.fetch = signedIn;
      expect((await open(folder)).some((a) => a.startsWith("the agent"))).toBe(false);
      failAfter("PUT");
      await restoreRules(plan, owner, left);
      expect(plan.unchecked).toBe(true);
    } finally {
      current.fetch = signedIn;
    }
    expect(await open(folder)).toEqual(was);
  });

  it("a person let in above while the stop is at work does not get in", async () => {
    const folder = await make([SHARED], []);
    const was = await open(folder);
    const plan = await stopPlan(folder, owner, pod, agent, []);
    before("DELETE", folder, () => setAgentAccess(new URL("../", folder).href, owner, ana, ["read"]));
    await expect(stopSharingAs(plan, owner, "follow")).rejects.toMatchObject({ status: 412 });
    expect(await open(folder)).toEqual(was);
  });

  it("rules made or deleted since are left as they are", async () => {
    const folder = await make([SHARED, PERSON]);
    const followed = await stopPlan(folder, owner, pod, agent, []);
    const left = await stopSharingAs(followed, owner, "follow");
    await put(folder + ".acl", acl([]));
    await expect(restoreRules(followed, owner, left)).rejects.toMatchObject(SINCE);
    await put(folder + ".acl", acl([SHARED, PERSON]));
    const kept = await stopPlan(folder, owner, pod, agent, []);
    const text = await stopSharingAs(kept, owner, "keep");
    await current.fetch(folder + ".acl", { method: "DELETE" });
    await expect(restoreRules(kept, owner, text)).rejects.toMatchObject(SINCE);
    expect(await open(folder)).toEqual([]);
  });
});

/** Every other write of rules in the app, on a folder open here and closed inside. */
describe("a change for one reader opens nothing to the others", () => {
  const network = cast.network.webId;
  const writes: Record<string, (folder: string) => Promise<unknown>> = {
    "the access panel": async (folder) => {
      const draft = await loadDraft(folder, owner, pod);
      addPerson(draft, mine);
      await saveDraft(draft, owner, pod);
    },
    "one agent (accepting a member, moving a collective)": (folder) => setAgentAccess(folder, owner, mine, ["read"]),
    "an agent's folders (You)": (folder) => setFolderAccess(folder, owner, pod, mine, ["read"]),
    "anyone with the link, already so": (folder) => setPublicAccess(folder, owner, ["read"]),
    "anyone signed in may append (an inbox)": (folder) => setAuthenticatedAccess(folder, owner, ["append"]),
    "sharing": (folder) => shareFolder(folder, owner, pod, agent, [mine]),
    "stop sharing, at once": async (folder) => {
      await setAgentAccess(folder, owner, agent, ["read"]);
      await stopSharing(folder, owner, agent);
    },
    "setting up a collective": (folder) =>
      runPlan([{ kind: "rules", url: folder, label: "", rules: { agents: [{ webId: mine, modes: ["read"] }], public: [], authenticated: [] } }], pod, owner),
  };
  it.each(Object.entries(writes))("%s", async (_name, write) => {
    const folder = await make([[PUBLIC, "Read", "here"], [named(ana), "Read", "both"], [named(ana), "Write", "here"], [named(network), "Read", "here"]]);
    const others = (list: string[]) => list.filter((a) => /: (read|write)/.test(a) && !/^(the agent|her own agent)/.test(a));
    const before = await open(folder);
    await write(folder);
    expect(others(await open(folder))).toEqual(others(before));
  });

  it("the pod itself, public on CSS and closed inside: naming a person there leaves it so", async () => {
    const folder = await make(null);
    const original = await getAccess(pod, owner);
    const text = await (await current.fetch(original.aclUrl)).text();
    expect(await open(folder)).toEqual([]);
    try {
      const draft = await loadDraft(pod, owner, pod);
      addPerson(draft, ana);
      await saveDraft(draft, owner, pod);
      expect(await open(folder)).toEqual(["a person: read the folder", "a person: read a.md", "a person: read sub/b.md"]);
    } finally {
      await put(original.aclUrl, text);
    }
  });
});

/** What an action promises is what it gives: the modes asked for, inside too, and no other. */
describe("a reader who had something on the folder only", () => {
  const all = (who: string, what: string[]) => what.map((w) => `${who}: ${w}`);
  const READ = ["read the folder", "read a.md", "read sub/b.md"];

  it.each([
    ["Append", ["add to the folder"]],
    ["Write", ["add to the folder"]],
    ["Control", []],
  ])("sharing gives the agent Read inside, not its %s", async (mode, kept) => {
    const folder = await make([[named(agent), mode, "here"]]);
    await shareFolder(folder, owner, pod, agent, []);
    expect(await open(folder)).toEqual(all("the agent", [...READ, ...kept]));
    expect((await readers["the agent"](folder + "a.md.acl")).status).toBe(403);
  });

  it("sharing gives your own agent Can edit inside, not its Control", async () => {
    const folder = await make([[named(mine), "Control", "here"]]);
    await shareFolder(folder, owner, pod, agent, [mine]);
    expect(await open(folder)).toEqual(expect.arrayContaining(all("her own agent", [...READ, "write a.md"])));
    expect((await readers["her own agent"](folder + "a.md.acl")).status).toBe(403);
  });

  it.each<[string, string, Grant, (folder: string) => Promise<unknown>]>([
    ["accepting a member", "a person", [named(ana), "Read", "here"], (f) => grantMemberRead([f], owner, ana)],
    ["moving a collective", "a person", [named(ana), "Read", "here"], (f) => addRead(f, owner, ana)],
    ["an agent's folders", "her own agent", [named(mine), "Read", "here"], (f) => setFolderAccess(f, owner, pod, mine, ["read"])],
    ["sharing", "the agent", [named(agent), "Read", "here"], (f) => shareFolder(f, owner, pod, agent, [])],
    ["setting up a collective", "the agent", [named(agent), "Read", "here"], (f) =>
      runPlan([{ kind: "rules", url: f, label: "", rules: { agents: [{ webId: agent, modes: ["read"] }], public: [], authenticated: [] } }], pod, owner)],
    ["taken out and put back in the panel", "a person", [named(ana), "Read", "here"], async (f) => {
      const draft = await loadDraft(f, owner, pod);
      draft.agents = [];
      addPerson(draft, ana);
      await saveDraft(draft, owner, pod);
    }],
  ])("%s: can read what is inside", async (_name, who, grant, write) => {
    const folder = await make([grant]);
    expect(await sharedWith(folder, owner, pod, agent)).toBe(false);
    await write(folder);
    expect(await open(folder)).toEqual(all(who, READ));
  });

  it("moving a collective adds Read inside, and leaves Write on the folder", async () => {
    const folder = await make([[named(ana), "Write", "here"]]);
    await addRead(folder, owner, ana);
    expect(await open(folder)).toEqual(all("a person", [...READ, "add to the folder"]));
  });
});

it("never leaves you out of your own folder: a folder above that names you for itself only is not followed", async () => {
  const folder = await make([SHARED]);
  const above = new URL("../", folder).href + ".acl";
  await put(above, acl([]).replace("; acl:default <./>", ""));
  const plan = await stopPlan(folder, owner, pod, agent, []);
  expect(plan.options.map((o) => o.choice)).toEqual(["keep"]);
  const draft = await loadDraft(folder, owner, pod);
  draft.visibility = "inherit";
  await expect(saveDraft(draft, owner, pod)).rejects.toThrow(/leave you without access/);
  expect((await current.fetch(folder + ".acl")).status).toBe(200);
});
