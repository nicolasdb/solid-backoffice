import { describe, it, expect, vi, beforeEach } from "vitest";

const calls: string[] = [];
let note = "";
let profile: { memberOf: string[]; delegates: string[]; inbox: string | null; name: string | null };
let choices: Map<string, string>;
let shared = true;
let people: Record<string, { inbox: string | null } | null> = {};
let failSend: string | null = null;
let inboxMessages: { url: string; rawType: string | null; object: string | null; target: string | null }[] = [];

const OLD = "https://pod.example/hs/config.ttl#hs";
const NEW = "https://pod.example/hs/collective.ttl#hs";
const POD = "https://pod.example/ines/";
const ME = POD + "profile/card#me";
const FOLDER = POD + "output/hs/";
const SAME = "http://www.w3.org/2002/07/owl#sameAs";
const COLLECTIVE = { configUrl: NEW.split("#")[0], layout: "collective" as const, group: NEW, name: "HS", roster: "https://pod.example/hs/collective/members.ttl", inbox: "https://pod.example/hs/inbox/", agent: "https://pod.example/hs/agent#me", sharing: true as const, movedFrom: OLD };

vi.mock("./read", () => ({ readTurtle: async (url: string) => (calls.push("read " + url), new Response(note, { status: 200 })) }));
vi.mock("./collective", async (orig) => ({
  ...(await orig<typeof import("./collective")>()),
  readOwnProfile: async () => profile,
  updateOwnProfile: async (_w: string, edit: { removes?: unknown }) => void calls.push("profile move " + (edit.removes ? "ok" : "?")),
  loadCollective: async () => COLLECTIVE,
  sendToInbox: async (inbox: string, turtle: string) => {
    calls.push("send " + inbox + " " + (turtle.match(/as:(Announce|Move)/)?.[1] ?? "?"));
    if (failSend === inbox) throw new Error("refused");
    return null;
  },
}));
vi.mock("./shared-folders", () => ({
  readChoices: async () => choices,
  moveChoice: async (_p: string, from: string, to: string) => void calls.push("choice " + from + " -> " + to),
}));
vi.mock("./sharing", () => ({ sharedWith: async () => shared }));
vi.mock("./admin", () => ({
  deleteMessage: async (u: string) => void calls.push("delete " + u),
  readInboxAt: async () => inboxMessages,
  readRoster: async () => ({ members: [ME, "https://x/a#me", "https://x/b#me", "https://x/c#me"].map((webId) => ({ webId, nick: null })), nicks: new Map() }),
  readPerson: async (w: string) => {
    const p = people[w];
    return p ? { webId: w, profile: { inbox: p.inbox }, problem: null } : { webId: w, profile: null, problem: "gone" };
  },
}));

const { followMove, tellMembers } = await import("./follow-move");
const { buildMove } = await import("./activity");
const { parseActivity } = await vi.importActual<typeof import("./admin")>("./admin");

beforeEach(() => {
  calls.length = 0;
  note = "<" + OLD + "> <" + SAME + "> <" + NEW + "> .";
  profile = { memberOf: [OLD], delegates: [], inbox: null, name: null };
  choices = new Map([[OLD, FOLDER]]);
  shared = true;
  failSend = null;
  inboxMessages = [];
});

describe("followMove", () => {
  it("without a message url, deletes the matching Move in your own inbox, and only that", async () => {
    const AS_MOVE = "https://www.w3.org/ns/activitystreams#Move";
    profile.inbox = POD + "inbox/";
    inboxMessages = [
      { url: POD + "inbox/m1", rawType: AS_MOVE, object: OLD, target: NEW },
      { url: POD + "inbox/m2", rawType: AS_MOVE, object: OLD, target: "https://elsewhere/c.ttl#x" },
      { url: POD + "inbox/m3", rawType: "https://www.w3.org/ns/activitystreams#Accept", object: OLD, target: NEW },
    ];
    await followMove(ME, POD, OLD, NEW);
    expect(calls.filter((c) => c.startsWith("delete"))).toEqual(["delete " + POD + "inbox/m1"]);
  });

  it("ignores a failure reading the inbox: the follow still succeeds", async () => {
    profile.inbox = POD + "inbox/";
    inboxMessages = null as never;
    await expect(followMove(ME, POD, OLD, NEW)).resolves.toMatchObject({ profile: true });
  });

  it("checks the note, then profile, choice, announcement, message, in that order", async () => {
    const out = await followMove(ME, POD, OLD, NEW, POD + "inbox/m1");
    expect(out).toEqual({ profile: true, choice: true, announced: true });
    expect(calls).toEqual([
      "read https://pod.example/hs/config.ttl",
      "profile move ok",
      "choice " + OLD + " -> " + NEW,
      "send https://pod.example/hs/inbox/ Announce",
      "delete " + POD + "inbox/m1",
    ]);
  });

  it("refuses a note that names another target or still declares a collective, writing nothing", async () => {
    note = "<" + OLD + "> <" + SAME + "> <https://evil.example/c.ttl#x> .";
    await expect(followMove(ME, POD, OLD, NEW)).rejects.toThrow(/does not say it moved/);
    note = "<" + OLD + "> a <https://w3id.org/solid-collective#Collective> ; <" + SAME + "> <" + NEW + "> .";
    await expect(followMove(ME, POD, OLD, NEW)).rejects.toThrow(/does not say it moved/);
    expect(calls.filter((c) => !c.startsWith("read"))).toEqual([]);
  });

  it("refuses when the profile does not name the collective", async () => {
    profile.memberOf = [];
    await expect(followMove(ME, POD, OLD, NEW)).rejects.toThrow(/does not say you belong/);
  });

  it("is idempotent: done already, no profile or choice write", async () => {
    profile.memberOf = [NEW];
    choices = new Map([[NEW, FOLDER]]);
    shared = false;
    const out = await followMove(ME, POD, OLD, NEW);
    expect(out).toEqual({ profile: false, choice: false, announced: false });
    expect(calls).toEqual(["read https://pod.example/hs/config.ttl"]);
  });

  it("retries the announcement when the profile and choice already moved", async () => {
    profile.memberOf = [NEW];
    choices = new Map([[NEW, FOLDER]]);
    const out = await followMove(ME, POD, OLD, NEW);
    expect(out).toEqual({ profile: false, choice: false, announced: true });
    expect(calls).toEqual(["read https://pod.example/hs/config.ttl", "send https://pod.example/hs/inbox/ Announce"]);
  });

  it("does not announce when the folder is not shared", async () => {
    shared = false;
    expect((await followMove(ME, POD, OLD, NEW)).announced).toBe(false);
  });
});

describe("tellMembers", () => {
  it("builds an as:Move that reads back", () => {
    const m = parseActivity(buildMove(ME, OLD, NEW, "s"), "https://x/m");
    expect(m).toMatchObject({ rawType: "https://www.w3.org/ns/activitystreams#Move", object: OLD, target: NEW, summary: "s" });
  });

  it("refuses a collective that did not move", async () => {
    await expect(tellMembers({ ...COLLECTIVE, movedFrom: undefined }, ME)).rejects.toThrow(/has not moved/);
    expect(calls).toEqual([]);
  });

  it("sends to each inbox and sorts who was told, who has none, who failed", async () => {
    people = { "https://x/a#me": { inbox: "https://x/a/inbox/" }, "https://x/b#me": { inbox: null }, "https://x/c#me": { inbox: "https://x/c/inbox/" } };
    failSend = "https://x/c/inbox/";
    const r = await tellMembers(COLLECTIVE, ME);
    expect(r.told).toEqual(["https://x/a#me"]);
    expect(r.noInbox).toEqual(["https://x/b#me"]);
    expect(r.failed).toEqual([{ webId: "https://x/c#me", reason: "refused" }]);
    expect(calls).toContain("send https://x/a/inbox/ Move");
  });
});
