// @vitest-environment jsdom
import { beforeEach, describe, it, expect, vi } from "vitest";

/** The set-up step on Collectives: when it shows, and what the form reads. The writes are src/lib/setup.test.ts's. */
vi.mock("./lib/setup", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./lib/setup")>()),
  setUpCollective: vi.fn(async (_pod: string, _o: string, _c: unknown, onProgress?: (p: unknown) => void) => {
    for (const kind of ["container", "rules", "container", "file"]) onProgress?.({ step: { kind, label: kind }, index: 0, total: 4, changed: true });
  }),
}));

const { renderCollectivesView } = await import("./collectives");
const { formChoices: choicesFrom, renderSetupStep, bindSetup, offerAgents } = await import("./setup-view");
const { pendingSetup, setSetup } = await import("./invite");
const { setUpCollective } = await import("./lib/setup");

const POD = "https://pod.example/m/";

const empty = {
  run: null,
  runError: null,
  profile: { name: null, memberOf: [], delegates: [], inbox: null },
  unadvertisedInbox: null,
  collectives: [],
  broken: [],
  other: [],
};

function form(values: Record<string, string>, sharing = false): HTMLFormElement {
  document.body.innerHTML = renderSetupStep(POD);
  const f = document.querySelector<HTMLFormElement>("#setup-form")!;
  for (const [k, v] of Object.entries(values)) (f.elements.namedItem(k) as HTMLInputElement).value = v;
  (f.elements.namedItem("sharing") as HTMLInputElement).checked = sharing;
  return f;
}

describe("the set-up step", () => {
  it("shows only to an account that runs no collective", () => {
    const view = (over: object) => renderCollectivesView({ ...empty, ...over } as never, POD);
    expect(view({})).toContain("Set up a collective on this pod");
    expect(view({ runError: "broken" })).not.toContain("Set up a collective on this pod");
  });

  it("says the short name is permanent", () => {
    expect(renderSetupStep(POD)).toMatch(/cannot be changed later/);
  });

  it("reads membership only, without agents", () => {
    const f = form({ title: "Maps", slug: "maps", agent: "https://x.example/a#me" });
    expect(choicesFrom(f)).toEqual({ slug: "maps", name: "Maps", sharing: false });
  });

  it("reads the agent with sharing, asks for no confronters, and refuses a bad WebID", () => {
    const f = form({ title: "Maps", slug: "maps", agent: "https://x.example/a#me" }, true);
    expect(choicesFrom(f)).toEqual({ slug: "maps", name: "Maps", sharing: true, agent: "https://x.example/a#me" });
    expect(renderSetupStep(POD)).not.toMatch(/onfronter/);
    expect(() => choicesFrom(form({ title: "Maps", slug: "maps", agent: "nope" }, true))).toThrow(/WebID/);
    expect(() => choicesFrom(form({ title: "Maps", slug: "Maps!" }))).toThrow(/lowercase/);
  });
});

describe("after setting up", () => {
  it("says what was done in one line, then draws the screen again", async () => {
    const f = form({ title: "Maps", slug: "maps" });
    let redrawn = 0;
    bindSetup(document.body, { webId: "https://pod.example/m/profile/card#me", podUrl: "https://pod.example/m/", profile: {} as never, rerender: () => redrawn++ });
    f.querySelector("button")!.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(redrawn).toBe(1);
    expect(document.querySelector(".toast")?.textContent).toContain("Maps is set up: 2 folders, their rules, collective.ttl public.");
    expect(document.querySelector(".toast")?.textContent).not.toContain("go back");
  });
});

describe("opened from a set-up link", () => {
  const context = (rerender = () => {}) => ({ webId: POD + "profile/card#me", podUrl: POD, profile: {} as never, rerender });
  const field = (id: string) => document.querySelector<HTMLInputElement>(`#setup-${id}`)!;
  /** The step as drawn while this link waits. */
  function linked(title: string, description = "", rerender?: () => void): void {
    setSetup({ pod: POD, title, description });
    document.body.innerHTML = renderSetupStep(POD);
    bindSetup(document.body, context(rerender));
  }
  beforeEach(() => {
    sessionStorage.clear();
    vi.mocked(setUpCollective).mockClear();
  });

  it("is open and filled in, the short name following the title as typing does, and writes nothing", () => {
    linked("Réseau ZZ", "Two\nlines");
    expect(document.querySelector<HTMLDetailsElement>("#setup-details")!.open).toBe(true);
    expect([field("title").value, field("slug").value, field("description").value]).toEqual(["Réseau ZZ", "reseau-zz", "Two\nlines"]);
    field("title").value = "Other name";
    field("title").dispatchEvent(new Event("input"));
    expect(field("slug").value).toBe("other-name");
    field("slug").value = "mine";
    field("slug").dispatchEvent(new Event("input"));
    field("title").value = "Third";
    field("title").dispatchEvent(new Event("input"));
    expect(field("slug").value).toBe("mine");
    expect(setUpCollective).not.toHaveBeenCalled();
  });

  it("keeps markup in the link as text", () => {
    const evil = `"><img src=x onerror=alert(1)></textarea><b>`;
    linked(evil, evil);
    expect([field("title").value, field("description").value]).toEqual([evil, evil]);
    expect(document.querySelector("#setup-form img, #setup-form b")).toBeNull();
  });

  it("stays closed and empty without a link", () => {
    document.body.innerHTML = renderSetupStep(POD);
    bindSetup(document.body, context());
    expect(document.querySelector<HTMLDetailsElement>("#setup-details")!.open).toBe(false);
    expect(field("title").value).toBe("");
    expect(document.querySelector("[data-setup-forget]")).toBeNull();
  });

  it("once set up, says to go back, without a link, and forgets the link", async () => {
    linked("Maps");
    document.querySelector<HTMLButtonElement>("#setup-form button[type=submit]")!.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(setUpCollective).toHaveBeenCalledOnce();
    const toast = document.querySelector(".toast")!;
    expect(toast.textContent).toContain("You can go back to the page that sent you here.");
    expect(toast.querySelector("a")).toBeNull();
    expect(pendingSetup()).toBeNull();
  });

  it("keeps the link, and what was typed, when the set-up fails", async () => {
    vi.mocked(setUpCollective).mockRejectedValueOnce(new Error("refused"));
    linked("Maps");
    document.querySelector<HTMLButtonElement>("#setup-form button[type=submit]")!.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(document.querySelector(".step-error")!.textContent).toBe("refused");
    expect(field("title").value).toBe("Maps");
    expect(pendingSetup()).not.toBeNull();
  });

  it("is forgotten with Not now", () => {
    let redrawn = 0;
    linked("Maps", "", () => redrawn++);
    document.querySelector<HTMLButtonElement>("[data-setup-forget]")!.click();
    expect(pendingSetup()).toBeNull();
    expect(redrawn).toBe(1);
  });
});

describe("the agent field", () => {
  const a = (n: string) => ({ webId: `https://kebab.pod.example/profile/${n}#me`, name: n });
  it("fills in the pod's one agent, and says so", () => {
    const f = form({ title: "x", slug: "x" }, true);
    offerAgents(f, [a("brochette")]);
    expect((f.elements.namedItem("agent") as HTMLInputElement).value).toBe(a("brochette").webId);
    expect(f.querySelector("#setup-agent-hint")!.textContent).toContain("brochette, this pod's agent");
  });

  it("offers several as suggestions and fills in none", () => {
    const f = form({ title: "x", slug: "x" }, true);
    offerAgents(f, [a("one"), a("two")]);
    expect((f.elements.namedItem("agent") as HTMLInputElement).value).toBe("");
    expect([...f.querySelectorAll("#setup-agent-options option")].map((o) => (o as HTMLOptionElement).value)).toEqual([a("one").webId, a("two").webId]);
  });

  it("keeps what was typed, and the first hint when there is no agent", () => {
    const f = form({ title: "x", slug: "x", agent: "https://elsewhere.example/a#me" }, true);
    offerAgents(f, [a("one")]);
    expect((f.elements.namedItem("agent") as HTMLInputElement).value).toBe("https://elsewhere.example/a#me");
    const g = form({ title: "x", slug: "x" }, true);
    offerAgents(g, []);
    expect(g.querySelector("#setup-agent-hint")!.textContent).toContain("Create it first, on You");
  });
});
