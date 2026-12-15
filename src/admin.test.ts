import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * The "You run" screen: what it shows about each request and member, and
 * which lib call each button makes. The order of writes inside those calls is
 * pinned in lib/admin.test.ts.
 */
const calls: string[] = [];

vi.mock("./lib/auth", () => ({ authFetch: vi.fn() }));
vi.mock("./lib/admin", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./lib/admin")>()),
  accept: async (_c: unknown, _o: string, m: { url: string }, _p: unknown, nick: string) => {
    calls.push(`accept ${m.url} ${nick}`);
    return { answered: true };
  },
  refuse: async (_c: unknown, _o: string, m: { url: string }) => {
    calls.push(`refuse ${m.url}`);
    return { answered: true };
  },
  removeMember: async (_c: unknown, _o: string, p: { webId: string }, reason?: string) => {
    calls.push(`remove ${p.webId}${reason ? ` "${reason}"` : ""}`);
    return { answered: true };
  },
  deleteMessage: async (url: string) => void calls.push(`delete ${url}`),
  memberReadTargets: async () => ["targets"],
  planAhead: async () => ({ plan: true }),
  acceptAhead: async (_c: unknown, _o: string, webId: string, local: string) => {
    if (failAhead) throw new Error("The server answered 500.");
    calls.push(`ahead ${webId} ${local}`);
  },
  grantIntegrator: async (folder: string, _o: string, webId: string) => void calls.push(`ideas ${folder} ${webId}`),
  grantMemberReads: async (_t: string[], _o: string, readers: string[]) => void readers.forEach((r) => calls.push(`grant ${r}`)),
}));

let failAhead = false;
const sent: string[] = [];
let inviteAnswer: unknown = { ok: true, webId: "https://pod.example/zed/profile/card#me", pod: "https://pod.example/zed/" };
vi.mock("./lib/invite-mail", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./lib/invite-mail")>()),
  inviteEndpoint: async () => null,
  sendInvite: async (_e: string, email: string) => (sent.push(email), inviteAnswer),
}));

vi.mock("./lib/relayout", () => ({
  canMove: async () => ({ ok: true }),
  leftovers: async () => [],
  dropForwardingNote: async (c: { group: string }) => void calls.push(`drop ${c.group}`),
  finishMoveTail: async (c: { group: string; movedFrom: string }, _o: string, onProgress?: (line: string) => void) => {
    calls.push(`finish move ${c.group}`);
    onProgress?.("Delete the old roster, membres.ttl");
    return { collective: { ...c, group: c.movedFrom.replace("config.ttl", "collective.ttl") }, kept: [] };
  },
  moveCollective: async (c: { group: string }, _o: string, onProgress?: (line: string) => void) => {
    calls.push(`move ${c.group}`);
    onProgress?.("Create collective/");
    return { collective: { ...c, group: c.group.replace("config.ttl", "collective.ttl"), movedFrom: c.group }, kept: [] };
  },
}));
vi.mock("./lib/follow-move", () => ({
  tellMembers: async (c: { group: string }) => {
    calls.push(`tell ${c.group}`);
    return { told: ["https://pod.example/amina/profile/card#me"], noInbox: ["https://pod.example/zoe/profile/card#me"], failed: [] };
  },
}));

vi.mock("./lib/setup", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./lib/setup")>()),
  finishSetUp: async (c: { configUrl: string }) => void calls.push(`finish ${c.configUrl}`),
  podAgents: async () => [{ webId: "https://pod.example/club/profile/brochette#me", name: "Brochette" }],
}));
vi.mock("./lib/sharing-setup", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./lib/sharing-setup")>()),
  turnOnSharing: async (c: { group: string }, _o: string, agent: string, onProgress?: (p: unknown) => void) => {
    calls.push(`sharing ${c.group} ${agent}`);
    onProgress?.({ step: { kind: "container", label: "Create snapshots/" }, index: 0, total: 2, changed: true });
    onProgress?.({ step: { kind: "file", label: "Turn sharing on in collective.ttl" }, index: 1, total: 2, changed: true });
  },
}));

const { renderRunView, bindRun, invitationFace, invitationLink, runSummary, dropNoteCheck } = await import("./admin");
type RunView = import("./admin").RunView;

const POD = "https://pod.example/hs/";
const COLLECTIVE = {
  configUrl: POD + "config.ttl",
  layout: "root" as const,
  group: POD + "config.ttl#hs",
  name: "HyperScope",
  roster: POD + "membres.ttl",
  inbox: POD + "inbox/",
  agent: POD + "agent#me",
  suggestedFolder: "output2/hs/",
  sharing: true as const,
};
const INES = "https://pod.example/ines/profile/card#me";
const AMINA = "https://pod.example/amina/profile/card#me";
const message = (over = {}) => ({
  url: POD + "inbox/j1", type: "Join" as const, rawType: null, actor: INES, object: COLLECTIVE.group,
  target: null, summary: null, published: null, problem: null, ...over,
});
const profile = (name: string, over = {}) => ({ name, memberOf: [COLLECTIVE.group], delegates: [], inbox: "https://x/inbox/", ...over });

let view: RunView;

beforeEach(() => {
  calls.length = 0;
  view = {
    collective: COLLECTIVE,
    owner: POD + "profile/card#me",
    requests: [{ message: message(), person: { webId: INES, profile: profile("Inès"), problem: null }, flags: [], listed: false, knownNick: null, nick: "ines", nickTakenBy: null }],
    members: [{
      webId: AMINA, profile: profile("Amina"), problem: null, nick: "amina", state: "member",
      canReadRoster: true, missing: [], announced: ["https://pod.example/amina/output2/hs/"],
    }],
    others: [message({ url: POD + "inbox/x", type: "other", actor: null, problem: "Not an activity: text/plain." })],
    podUrl: POD,
    inboxError: null,
    membersError: null,
  };
});

function render(): HTMLElement {
  const app = document.createElement("div");
  document.body.replaceChildren(app);
  app.innerHTML = renderRunView(view);
  bindRun(app, view, () => calls.push("rerender"));
  return app;
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("Invite by email", () => {
  it("shows no form when the provider lists no invite endpoint", () => {
    expect(render().querySelector("#invite-form")).toBeNull();
  });

  it("shows the form beside the link when the endpoint is listed", () => {
    view.inviteEndpoint = "https://pod.example/.account/invite/";
    const app = render();
    expect(app.querySelector("#invite-form input[type=email]")).not.toBeNull();
    expect(app.textContent).toContain("Send the invitation");
  });

  it("sends, then accepts ahead for the WebID the server returned", async () => {
    view.inviteEndpoint = "https://pod.example/.account/invite/";
    sent.length = 0;
    const app = render();
    app.querySelector<HTMLInputElement>("#invite-email")!.value = "zed@example.org";
    app.querySelector<HTMLFormElement>("#invite-form")!.requestSubmit();
    await tick();
    await tick();
    expect(sent).toEqual(["zed@example.org"]);
    expect(calls).toContain("ahead https://pod.example/zed/profile/card#me zed");
  });

  it("writes nothing and sends nothing when the server refuses, and says why", async () => {
    view.inviteEndpoint = "https://pod.example/.account/invite/";
    inviteAnswer = { ok: false, reason: "exists", words: "zed@example.org already has an account." };
    const app = render();
    app.querySelector<HTMLInputElement>("#invite-email")!.value = "zed@example.org";
    app.querySelector<HTMLFormElement>("#invite-form")!.requestSubmit();
    await tick();
    await tick();
    expect(calls.some((c) => c.startsWith("ahead"))).toBe(false);
    expect(app.querySelector("#invite-step .step-error")!.textContent).toContain("already has an account");
    inviteAnswer = { ok: true, webId: "https://pod.example/zed/profile/card#me", pod: null };
  });

  it("says how to finish when giving access stops after the mail went out", async () => {
    view.inviteEndpoint = "https://pod.example/.account/invite/";
    failAhead = true;
    const app = render();
    app.querySelector<HTMLInputElement>("#invite-email")!.value = "zed@example.org";
    app.querySelector<HTMLFormElement>("#invite-form")!.requestSubmit();
    await tick();
    await tick();
    failAhead = false;
    const words = app.querySelector("#invite-step .step-error")!.textContent!;
    expect(words).toContain("zed@example.org was invited");
    expect(words).toContain('"Let them read it"');
  });

  it("refuses something that is not an address, before any call", async () => {
    view.inviteEndpoint = "https://pod.example/.account/invite/";
    sent.length = 0;
    const app = render();
    app.querySelector<HTMLInputElement>("#invite-email")!.value = "not an address";
    app.querySelector<HTMLFormElement>("#invite-form")!.requestSubmit();
    await tick();
    expect(sent).toEqual([]);
  });
});

describe("You run", () => {
  it("opens another message inside Pods, in words with the short type", () => {
    view.others = [message({ url: POD + "inbox/a1", type: "other", rawType: "https://www.w3.org/ns/activitystreams#Accept", actor: AMINA })];
    const li = render().querySelector(".run-others li")!;
    expect(li.querySelector("a")!.getAttribute("href")).toBe("#/p/inbox/a1");
    expect(li.textContent).toContain("Amina accepted you.");
    expect(li.textContent).not.toContain("activitystreams");
  });

  it("shows a request with the requester's own declarations and a suggested short name", () => {
    const app = render();
    expect(app.textContent).toContain("Inès asks to join");
    expect(app.textContent).toContain("Profile says they belong to HyperScope");
    expect(app.querySelector<HTMLInputElement>("#accept-0 input[name=nick]")!.value).toBe("ines");
  });

  it("accepts with the short name typed, then re-renders from the pods", async () => {
    const app = render();
    app.querySelector<HTMLInputElement>("#accept-0 input[name=nick]")!.value = "ines-b";
    app.querySelector<HTMLFormElement>("#accept-0")!.requestSubmit();
    await tick();
    expect(calls).toEqual([`accept ${POD}inbox/j1 ines-b`, "rerender"]);
  });

  it("refuses", async () => {
    const app = render();
    app.querySelector<HTMLButtonElement>("#refuse-0")!.click();
    await tick();
    expect(calls).toEqual([`refuse ${POD}inbox/j1`, "rerender"]);
  });

  it("shows flags, and keeps the short name a returning member already has", () => {
    view.requests[0] = { ...view.requests[0], flags: ["Their profile does not say they belong to HyperScope."], knownNick: "ines" };
    const app = render();
    expect(app.textContent).toContain("does not say they belong");
    expect(app.querySelector<HTMLInputElement>("#accept-0 input[name=nick]")!.readOnly).toBe(true);
  });

  it("lists members with their state and announcements, and asks before removing", async () => {
    const app = render();
    expect(app.textContent).toContain("Member: both sides agree.");
    expect(app.textContent).toContain("only their pod can confirm");
    expect(app.querySelector("[data-member] code")!.textContent).toBe("output2/hs/");
    const remove = app.querySelector<HTMLButtonElement>("[data-remove='0']")!;
    remove.click();
    await tick();
    expect(calls).toEqual([]);
    expect(remove.textContent).toBe("Yes, remove Amina");
    remove.click();
    await tick();
    expect(calls).toEqual([`remove ${AMINA}`, "rerender"]);
  });

  it("shows no Shares for a membership-only collective, and says what accepting grants instead", () => {
    view.collective = { ...COLLECTIVE, sharing: false, agent: undefined, suggestedFolder: undefined };
    const app = render();
    expect([...app.querySelectorAll("th")].map((th) => th.textContent)).not.toContain("Shares");
    expect(app.querySelector("[data-label=Shares]")).toBeNull();
    expect(app.textContent).toContain("HyperScope does not collect shared folders: accepting someone lets them read the roster, nothing else.");
    view.members = [];
    expect(render().textContent).toContain("does not collect shared folders");
  });

  it("asks for an optional reason only once removing is armed, and sends it", async () => {
    const app = render();
    expect(app.querySelector("input[name=remove-reason]")).toBeNull();
    const remove = app.querySelector<HTMLButtonElement>("[data-remove='0']")!;
    remove.click();
    const reason = app.querySelector<HTMLInputElement>("input[name=remove-reason]")!;
    expect(document.activeElement).toBe(reason);
    reason.value = "Plus actif depuis un an.";
    remove.click();
    await tick();
    expect(calls).toEqual([`remove ${AMINA} "Plus actif depuis un an."`, "rerender"]);
  });

  it("proposes a free short name when the plain one is another member's, and says so", () => {
    view.requests[0] = { ...view.requests[0], nick: "ines-2", nickTakenBy: '"ines" is Inès D.\'s' };
    const app = render();
    expect(app.querySelector<HTMLInputElement>("#accept-0 input[name=nick]")!.value).toBe("ines-2");
    expect(app.textContent).toContain(`"ines" is Inès D.'s already`);
  });

  it("offers to finish an acceptance when a member cannot read the roster", () => {
    view.members[0] = { ...view.members[0], canReadRoster: false };
    const app = render();
    expect(app.querySelector("[data-grant='0']")).not.toBeNull();
  });

  it("offers to finish what a member or their agents cannot read yet, and grants the agents with them", async () => {
    const agent = "https://pod.example/amina/profile/claude#me";
    view.members[0] = { ...view.members[0], profile: profile("Amina", { delegates: [agent] }), missing: ["confrontations/"] };
    const app = render();
    expect(app.textContent!.replace(/\s+/g, " ")).toContain("They or their agents cannot use confrontations/ yet.");
    app.querySelector<HTMLButtonElement>("[data-grant='0']")!.click();
    await tick();
    expect(calls).toEqual([`grant ${AMINA}`, `grant ${agent}`, "rerender"]);
  });

  it("gives the ideas folder to a member who lacks it, with the same button", async () => {
    view.members[0] = { ...view.members[0], missing: ["integrator/"] };
    const app = render();
    app.querySelector<HTMLButtonElement>("[data-grant='0']")!.click();
    await tick();
    expect(calls).toEqual([`grant ${AMINA}`, `ideas ${POD}integrator/ ${AMINA}`, "rerender"]);
  });

  it("keeps messages it does not understand visible, and deletable", async () => {
    const app = render();
    expect(app.textContent).toContain("Not an activity: text/plain.");
    app.querySelector<HTMLButtonElement>("[data-delete='0']")!.click();
    await tick();
    expect(calls).toEqual([`delete ${POD}inbox/x`, "rerender"]);
  });

  it("says what could not be read instead of showing an empty list", () => {
    view = { ...view, requests: [], members: [], inboxError: "Could not read the inbox (403).", membersError: "Could not read the roster (403)." };
    const app = render();
    expect(app.textContent).toContain("Could not read the inbox (403).");
    expect(app.querySelector("#run-members-title")!.textContent).toBe("Members · ?");
  });

  it("puts the path, the invitation link and the requests waiting in the header", () => {
    const app = render();
    const head = app.querySelector(".run-head")!;
    expect(head.querySelector("h1")!.textContent).toBe("HyperScope");
    expect(head.querySelector("[data-copy]")!.getAttribute("data-copy")).toContain(`?collective=${COLLECTIVE.configUrl}`);
    expect(head.querySelector(".crumbs a")!.getAttribute("href")).toBe("#/c");
    expect(head.textContent).toContain("1 request");
    expect(app.querySelector("#run-members-title")!.textContent).toBe("Members · 1");
  });

  it("copies the invitation link when it is clicked", async () => {
    let copied = "";
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async (t: string) => void (copied = t) }, configurable: true });
    render().querySelector<HTMLButtonElement>(".run-head [data-copy]")!.click();
    await tick();
    expect(copied).toContain(`?collective=${COLLECTIVE.configUrl}`);
  });

  it("copies a member's whole WebID from the members table, like the invitation link", async () => {
    let copied = "";
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async (t: string) => void (copied = t) }, configurable: true });
    render().querySelector<HTMLButtonElement>("[data-member] [data-copy]")!.click();
    await tick();
    expect(copied).toBe(AMINA);
  });

  it("gives the invitation link on localhost too, saying it works only on this computer", () => {
    const head = render().querySelector(".run-head")!;
    expect(head.querySelector<HTMLElement>("[data-copy]")!.dataset.copy).toContain(`?collective=${COLLECTIVE.configUrl}`);
    expect(head.textContent).toContain("works only on this computer");
  });

  it("gives the invitation link to copy once served online, with no local note", () => {
    const real = window.location;
    Object.defineProperty(window, "location", { value: new URL("https://test.example/"), configurable: true });
    try {
      const head = render().querySelector(".run-head")!;
      const copy = head.querySelectorAll<HTMLElement>("[data-copy]");
      expect(copy.length).toBe(1);
      expect(copy[0].dataset.copy).toBe(`https://test.example/?collective=${COLLECTIVE.configUrl}`);
      expect(head.textContent).not.toContain("only on this computer");
      expect(new URL(copy[0].dataset.copy!).searchParams.get("collective")).toBe(COLLECTIVE.configUrl);
    } finally {
      Object.defineProperty(window, "location", { value: real, configurable: true });
    }
  });

  it("filters the members on screen by name, short name or address", () => {
    view.members.push({ ...view.members[0], webId: INES, profile: profile("Inès"), nick: "ines", announced: [] });
    const app = render();
    const find = app.querySelector<HTMLInputElement>("#find-member")!;
    const visible = () => [...app.querySelectorAll<HTMLElement>("[data-member]")].filter((r) => !r.hidden).map((r) => r.querySelector("strong")!.textContent);

    find.value = "amin";
    find.dispatchEvent(new Event("input"));
    expect(visible()).toEqual(["Amina"]);

    find.value = "pod.example";
    find.dispatchEvent(new Event("input"));
    expect(visible()).toEqual([]);

    find.value = "/ines/";
    find.dispatchEvent(new Event("input"));
    expect(visible()).toEqual(["Inès"]);

    find.value = "nobody";
    find.dispatchEvent(new Event("input"));
    expect(visible()).toEqual([]);
    expect(app.querySelector<HTMLElement>("#find-none")!.hidden).toBe(false);
  });

  it("jumps between sections with buttons, leaving the address to the router", () => {
    const app = render();
    const before = location.hash;
    const chips = [...app.querySelectorAll<HTMLButtonElement>("[data-jump]")];
    expect(chips.map((c) => c.textContent!.replace(/\s+/g, " ").trim())).toEqual(["Requests 1", "Members 1", "Other 1"]);
    Element.prototype.scrollIntoView = () => {};
    chips[1].click();
    expect(document.activeElement!.id).toBe("run-members");
    expect(location.hash).toBe(before);
  });
});

describe("moving to the new layout (ADR 006 §10)", () => {
  it("is not offered beside a collective.ttl, and says why it cannot move yet", () => {
    expect(render().querySelector("#move-step")).toBeNull();
    view = { ...view, move: { ok: false, reason: "It holds snapshots or confrontations (depots/ is not empty)." } };
    const step = render().querySelector("#move-step")!;
    expect(step.querySelector("button")!.disabled).toBe(true);
    expect(step.textContent).toContain("depots/ is not empty");
    expect(step.querySelector("#move-now")).toBeNull();
  });

  it("confirms inline, then moves, tells the members, lists who has no inbox, and redraws only on Done", async () => {
    view = { ...view, move: { ok: true } };
    const app = render();
    expect(app.querySelector<HTMLElement>("#move-confirm")!.hidden).toBe(true);
    app.querySelector<HTMLButtonElement>("#move-start")!.click();
    expect(app.querySelector<HTMLElement>("#move-confirm")!.hidden).toBe(false);
    app.querySelector<HTMLButtonElement>("#move-now")!.click();
    await tick();
    await tick();
    expect(calls).toEqual([`move ${COLLECTIVE.group}`, `tell ${POD}collective.ttl#hs`]);
    expect(app.querySelector(".move-log")!.textContent).toContain("Create collective/");
    const report = app.querySelector(".move-report")!.textContent!;
    expect(report).toContain("1 member was told");
    expect(report).toContain("zoe");
    app.querySelector<HTMLButtonElement>("#move-done")!.click();
    expect(calls).toContain("rerender");
  });
});

describe("finishing a move that stopped after the note", () => {
  it("lists what is left, finishes it, then tells the members again", async () => {
    const moved = { ...COLLECTIVE, configUrl: POD + "collective.ttl", layout: "collective" as const, group: POD + "collective.ttl#hs", movedFrom: COLLECTIVE.group };
    view = { ...view, collective: moved, moveLeft: [POD + "membres.ttl", POD + "principles/"] };
    const app = render();
    const step = app.querySelector("#move-step")!;
    expect(step.textContent).toContain("membres.ttl");
    expect(step.textContent).toContain("principles/");
    app.querySelector<HTMLButtonElement>("#move-now")!.click();
    await tick();
    await tick();
    expect(calls).toEqual([`finish move ${moved.group}`, `tell ${moved.group}`]);
    expect(app.querySelector(".move-log")!.textContent).toContain("old roster");
  });

  it("is not shown while the set-up itself is unfinished", () => {
    view = { ...view, move: null, unfinished: true };
    expect(render().querySelector("#move-step")).toBeNull();
  });
});

describe("removing the old address", () => {
  const moved = () => ({ ...COLLECTIVE, configUrl: POD + "collective.ttl", layout: "collective" as const, group: POD + "collective.ttl#hs", movedFrom: COLLECTIVE.group });

  it("confirms inline, then drops the note and redraws", async () => {
    view = { ...view, collective: moved(), dropNote: { ok: true } };
    const app = render();
    expect(app.querySelector<HTMLElement>("#drop-confirm")!.hidden).toBe(true);
    app.querySelector<HTMLButtonElement>("#drop-start")!.click();
    expect(app.querySelector<HTMLElement>("#drop-confirm")!.hidden).toBe(false);
    app.querySelector<HTMLButtonElement>("#drop-now")!.click();
    await tick();
    await tick();
    expect(calls).toEqual([`drop ${POD}collective.ttl#hs`, "rerender"]);
  });

  it("names who still uses the old address, with no button", () => {
    view = { ...view, collective: moved(), dropNote: { ok: false, waiting: ["Amina", "Zoe"] } };
    const step = render().querySelector("#drop-note-step")!;
    expect(step.textContent).toContain("Still using the old address: Amina, Zoe.");
    expect(step.querySelector("button")!.disabled).toBe(true);
    expect(step.querySelector("#drop-now")).toBeNull();
  });

  it("is not shown before the move", () => {
    expect(render().querySelector("#drop-note-step")).toBeNull();
  });

  it("counts a member only when their readable profile names the new address exactly", () => {
    const c = moved();
    const m = (webId: string, p: ReturnType<typeof profile> | null) => ({ ...view.members[0], webId, profile: p });
    const members = [
      m(AMINA, profile("Amina", { memberOf: [c.group] })),
      m(INES, profile("Inès", { memberOf: [c.movedFrom] })),
      m("https://pod.example/zoe/profile/card#me", null),
      m(view.owner, null),
    ];
    expect(dropNoteCheck(c, view.owner, members)).toEqual({ ok: false, waiting: ["Inès", "https://pod.example/zoe/profile/card#me"] });
    expect(dropNoteCheck(c, view.owner, members.slice(0, 1))).toEqual({ ok: true });
  });
});

describe("the invitation link", () => {
  it("shows the app's host and the config's tail; copies the whole link", () => {
    const link = "https://test.nicolasdb.eu/?collective=https://pod.nicolasdb.eu/hyperscope/config.ttl";
    expect(invitationFace(link)).toBe("test.nicolasdb.eu/?collective=…/hyperscope/config.ttl");
  });
});

describe("the invitation link of another provider", () => {
  it("points to the backoffice the collective's provider names, else this app", () => {
    const c = "https://pod.syntonie.be/collective/collective.ttl";
    expect(invitationLink({ configUrl: c } as never, "https://backoffice.syntonie.be/")).toBe(
      "https://backoffice.syntonie.be/?collective=https://pod.syntonie.be/collective/collective.ttl"
    );
    expect(invitationLink({ configUrl: c } as never, null)).toBe(invitationLink({ configUrl: c } as never));
    expect(invitationFace(invitationLink({ configUrl: c } as never, "https://backoffice.syntonie.be/"))).toBe(
      "backoffice.syntonie.be/?collective=…/collective/collective.ttl"
    );
  });
});

describe("a set-up left half-done", () => {
  it("offers one step to finish it, and says so on the card", async () => {
    expect(render().querySelector("#finish-setup")).toBeNull();
    view = { ...view, unfinished: true };
    expect(runSummary(view)).toMatch(/not finished/);
    const app = render();
    app.querySelector<HTMLButtonElement>("#finish-setup")!.click();
    await tick();
    expect(calls).toEqual([`finish ${POD}config.ttl`, "rerender"]);
  });
});

describe("Turn on sharing", () => {
  const CLUB = "https://pod.example/club/";
  const ONLY = {
    configUrl: CLUB + "collective.ttl",
    layout: "collective" as const,
    group: CLUB + "collective.ttl#club",
    name: "Club",
    roster: CLUB + "collective/members.ttl",
    inbox: CLUB + "inbox/",
    sharing: false as const,
  };
  const BROCHETTE = CLUB + "profile/brochette#me";
  const open = async (app: HTMLElement) => {
    const details = app.querySelector<HTMLDetailsElement>("#sharing-details")!;
    details.open = true;
    details.dispatchEvent(new Event("toggle"));
    await tick();
  };

  it("shows only on a membership-only collective in the collective/ layout, with nothing else waiting", () => {
    view.collective = ONLY;
    expect(render().querySelector("#sharing-step")).not.toBeNull();
    expect(render().textContent).toContain("Turn on sharing");
    view.unfinished = true;
    expect(render().querySelector("#sharing-step")).toBeNull();
    view.unfinished = false;
    view.collective = { ...ONLY, layout: "root", configUrl: CLUB + "config.ttl" };
    expect(render().querySelector("#sharing-step")).toBeNull();
    view.collective = COLLECTIVE;
    expect(render().querySelector("#sharing-step")).toBeNull();
  });

  it("says why first, and what the agent will be able to do", () => {
    view.collective = ONLY;
    const text = render().querySelector("#sharing-step")!.textContent!.replace(/\s+/g, " ");
    expect(text).toContain("Members put what they want to pool in one folder of their pod");
    expect(text).toContain("This agent will read every folder members share with Club, and write in collective/snapshots/");
    expect(text).toContain("You, New agent");
    expect(text).toContain('members you already accepted get "Let them read it"'.replace("members", "Members"));
  });

  it("fills in the pod's one agent, runs at once on the button, lists each write, then redraws", async () => {
    view.collective = ONLY;
    const app = render();
    await open(app);
    expect(app.querySelector<HTMLInputElement>("#sharing-agent")!.value).toBe(BROCHETTE);
    expect(app.querySelector("#sharing-confirm")).toBeNull(); // no second confirmation
    app.querySelector<HTMLFormElement>("#sharing-form")!.requestSubmit();
    await tick();
    expect(calls).toEqual([`sharing ${ONLY.group} ${BROCHETTE}`, "rerender"]);
    expect([...app.querySelectorAll(".sharing-log li")].map((li) => li.textContent)).toEqual([
      "Create snapshots/",
      "Turn sharing on in collective.ttl",
    ]);
  });

  it("refuses a bad WebID before asking", () => {
    view.collective = ONLY;
    const app = render();
    app.querySelector<HTMLInputElement>("#sharing-agent")!.value = "not a webid";
    app.querySelector<HTMLFormElement>("#sharing-form")!.requestSubmit();
    expect(calls).toEqual([]);
    expect(app.querySelector<HTMLElement>("#sharing-step .step-error")!.hidden).toBe(false);
  });

  it("keeps the agent collective.ttl already names", () => {
    view.collective = { ...ONLY, agent: BROCHETTE };
    const field = render().querySelector<HTMLInputElement>("#sharing-agent")!;
    expect(field.value).toBe(BROCHETTE);
    expect(field.readOnly).toBe(true);
  });
});
