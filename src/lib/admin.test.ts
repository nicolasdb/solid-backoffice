import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * Admin side of the handshake. The pure parts are tested as they are; the
 * writes are tested for their ORDER, which is what keeps a failure halfway
 * recoverable. The protocol against a real server is in test/pods/admin.test.ts.
 */
const calls: string[] = [];
let inherited = false;
let failAt: string | null = null;
let rosterText = "";
let integratorThere = false;
/** Only integrator/ has no rules of its own. */
let ideasInherited = false;
/** Who integrator/ names, for readAccess and getAccess alike. */
let ideasAgents: { webId: string; modes: string[] }[] = [];
/** Their rule covers the folder itself, not what is in it. */
let ideasFolderOnly = false;

function step(name: string): void {
  calls.push(name);
  if (failAt && name.startsWith(failAt)) throw new Error(`${name} failed`);
}

vi.mock("./auth", () => ({
  authFetch: async (url: string, init?: RequestInit) => {
    step(`${init?.method ?? "GET"} ${url}`);
    return new Response(null, { status: 205 });
  },
}));
vi.mock("./pod", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./pod")>()),
  exists: async (url: string) => url.endsWith("depots/") || (integratorThere && url.endsWith("integrator/")),
}));
vi.mock("./acl", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./acl")>()),
  getAccess: async (url: string) =>
    url.endsWith("integrator/") ? { agents: ideasAgents, inherits: { agents: ideasFolderOnly ? [] : ideasAgents }, inherited: inherited || ideasInherited } : { agents: [], inherits: { agents: [] }, inherited },
  readAccess: async () => ({ agents: [], inherited }),
  setAgentAccess: async (url: string, _o: string, agent: string, modes: string[]) =>
    step(`acl ${url} ${agent} ${modes.join(",") || "none"}`),
}));
vi.mock("./conditional", () => ({
  updateDocument: async (url: string, transform: (t: string) => string) => {
    step(`roster ${url}`);
    rosterText = transform(rosterText);
  },
}));
vi.mock("./collective", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./collective")>()),
  sendToInbox: async (inbox: string, turtle: string) => {
    step(`send ${inbox} ${turtle.match(/as:(Accept|Reject|Remove)/)?.[1]}`);
    return null;
  },
}));

const admin = await import("./admin");
const activity = await import("./activity");
const { buildJoin, buildAnnounce, buildUndoAnnounce } = activity;
const { NS } = await import("./vocab");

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
const OWNER = POD + "profile/card#me";
const INES = "https://pod.example/ines/profile/card#me";
const JOIN_URL = POD + "inbox/j1";
const INES_AGENT = "https://pod.example/ines/profile/claude#me";
const ines = (over: Partial<{ memberOf: string[]; inbox: string | null; name: string | null; delegates: string[] }> = {}) => ({
  webId: INES,
  profile: { name: "Inès", memberOf: [COLLECTIVE.group], delegates: [], inbox: "https://pod.example/ines/inbox/", ...over },
  problem: null,
});

beforeEach(() => {
  calls.length = 0;
  inherited = false;
  failAt = null;
  integratorThere = false;
  ideasInherited = false;
  ideasAgents = [];
  ideasFolderOnly = false;
  rosterText = "# written by hand\n<config.ttl#hs> <http://xmlns.com/foaf/0.1/member> <https://pod.example/amina#me> .\n";
});

describe("parseActivity", () => {
  it("reads back what the member side sends", () => {
    const join = admin.parseActivity(buildJoin(INES, COLLECTIVE.group, "Inès", new Date("2026-09-25T10:00:00Z")), JOIN_URL);
    expect(join).toMatchObject({ type: "Join", actor: INES, object: COLLECTIVE.group, summary: "Inès asks to join.", problem: null });
    expect(join.published).toBe("2026-09-25T10:00:00.000Z");
    const ann = admin.parseActivity(buildAnnounce(INES, "https://pod.example/ines/output2/hs/", COLLECTIVE.group), JOIN_URL);
    expect(ann).toMatchObject({ type: "Announce", object: "https://pod.example/ines/output2/hs/", target: COLLECTIVE.group });
  });

  it("reads a stop-sharing message as an Undo of that folder's announcement", () => {
    const folder = "https://pod.example/ines/output2/hs/";
    const undo = admin.parseActivity(buildUndoAnnounce(INES, folder, COLLECTIVE.group), JOIN_URL);
    expect(undo).toMatchObject({ type: "Undo", actor: INES, object: folder, target: COLLECTIVE.group, problem: null });
    // An Undo of anything else is not understood: kept as "other".
    const other = admin.parseActivity(`<> a <${NS.as}Undo>; <${NS.as}actor> <${INES}>; <${NS.as}object> <${folder}>.`, JOIN_URL);
    expect(other.type).toBe("other");
  });

  it("lists a folder as shared when its latest message is an announcement: share, stop, share again", () => {
    const folder = "https://pod.example/ines/output2/hs/";
    const at = (t: string) => new Date(`2026-09-27T${t}:00Z`);
    const msg = (turtle: string) => admin.parseActivity(turtle, JOIN_URL);
    const shared = msg(buildAnnounce(INES, folder, COLLECTIVE.group, at("10:00")));
    const stopped = msg(buildUndoAnnounce(INES, folder, COLLECTIVE.group, at("11:00")));
    const again = msg(buildAnnounce(INES, folder, COLLECTIVE.group, at("12:00")));
    expect(admin.announcedBy([shared], INES)).toEqual([folder]);
    expect(admin.announcedBy([stopped, shared], INES)).toEqual([]); // order in the inbox does not matter
    expect(admin.announcedBy([again, stopped, shared], INES)).toEqual([folder]);
    expect(admin.announcedBy([shared, shared], INES)).toEqual([folder]);
    expect(admin.announcedBy([shared], "https://pod.example/other#me")).toEqual([]);
  });

  it("keeps a message it does not understand, naming its type", () => {
    const like = admin.parseActivity(`<> a <${NS.as}Like>; <${NS.as}actor> <${INES}>.`, JOIN_URL);
    expect(like).toMatchObject({ type: "other", rawType: NS.as + "Like", actor: INES, problem: null });
    expect(admin.parseActivity("not turtle {", JOIN_URL)).toMatchObject({ type: "other" });
    expect(admin.parseActivity("not turtle {", JOIN_URL).problem).toMatch(/Turtle/);
  });

  it("lists an inbox's contents", () => {
    const listing = `<> <${NS.ldp}contains> <j1>, <j2>.`;
    expect(admin.parseInboxListing(listing, COLLECTIVE.inbox)).toEqual([POD + "inbox/j1", POD + "inbox/j2"]);
  });
});

describe("requestFlags", () => {
  const join = { url: JOIN_URL, type: "Join" as const, rawType: null, actor: INES, object: COLLECTIVE.group, target: null, summary: null, published: null, problem: null };

  it("says nothing when both sides agree", () => {
    expect(admin.requestFlags(join, ines(), COLLECTIVE)).toEqual([]);
  });

  it("flags a request the profile does not back, or aimed elsewhere, or unreadable", () => {
    expect(admin.requestFlags(join, ines({ memberOf: [] }), COLLECTIVE)[0]).toMatch(/does not say/);
    expect(admin.requestFlags({ ...join, object: "https://x.example/c#c" }, ines(), COLLECTIVE)[0]).toMatch(/another collective/);
    expect(admin.requestFlags(join, { webId: INES, profile: null, problem: "404" }, COLLECTIVE)[0]).toMatch(/could not be read/);
  });

  it("suggests a nick from the name, else the pod segment", () => {
    expect(admin.suggestNick(ines())).toBe("ines");
    expect(admin.suggestNick(ines({ name: null }))).toBe("ines");
  });

  it("suggests a free nick when another member already holds that one", () => {
    expect(admin.suggestNick(ines(), ["amina", "ines"])).toBe("ines-2");
    expect(admin.suggestNick(ines(), ["ines", "ines-2"])).toBe("ines-3");
  });
});

describe("roster text", () => {
  const add = (text: string, webId: string, nick: string) => admin.addMemberText(text, COLLECTIVE.roster, COLLECTIVE.group, webId, nick);
  const members = (text: string) => admin.parseRosterEntries(text, COLLECTIVE.roster, COLLECTIVE.group).members;

  it("appends member and nick, keeping comments", () => {
    const next = add(rosterText, INES, "ines");
    expect(next.startsWith(rosterText)).toBe(true);
    expect(members(next)).toContainEqual({ webId: INES, nick: "ines" });
  });

  it("is idempotent, and keeps an existing nick for a returning member", () => {
    const once = add(rosterText, INES, "ines");
    expect(add(once, INES, "other")).toBe(once);
    const removed = admin.removeMemberText(once, COLLECTIVE.roster, COLLECTIVE.group, INES);
    const back = add(removed, INES, "other");
    expect(members(back)).toContainEqual({ webId: INES, nick: "ines" });
  });

  it("refuses a taken or unusable nick", () => {
    const once = add(rosterText, INES, "ines");
    expect(() => add(once, "https://pod.example/other#me", "ines")).toThrow(/already used/);
    expect(() => add(rosterText, INES, "Inès!")).toThrow(/cannot be used/);
  });

  it("removes only the member line, keeping the nick and the comments", () => {
    const once = add(rosterText, INES, "ines");
    const next = admin.removeMemberText(once, COLLECTIVE.roster, COLLECTIVE.group, INES);
    expect(members(next).map((m) => m.webId)).toEqual(["https://pod.example/amina#me"]);
    expect(next).toContain("# written by hand");
    expect(next).toContain('"ines"');
  });

  it("refuses to remove a member written in a form it cannot edit", () => {
    const packed = `<config.ttl#hs> <http://xmlns.com/foaf/0.1/member> <${INES}>, <https://pod.example/amina#me> .\n`;
    expect(() => admin.removeMemberText(packed, COLLECTIVE.roster, COLLECTIVE.group, INES)).toThrow(/by hand/);
  });
});

describe("order of writes", () => {
  const join = { url: JOIN_URL, type: "Join" as const, rawType: null, actor: INES, object: COLLECTIVE.group, target: null, summary: null, published: null, problem: null };

  it("accepts: roster, then grants, then as:Accept, then deletes the request", async () => {
    await admin.accept(COLLECTIVE, OWNER, join, ines(), "ines");
    expect(calls).toEqual([
      `roster ${COLLECTIVE.roster}`,
      `acl ${COLLECTIVE.roster} ${INES} read`,
      `acl ${POD}depots/ ${INES} read`,
      "send https://pod.example/ines/inbox/ Accept",
      `DELETE ${JOIN_URL}`,
    ]);
  });

  it("accepts ahead (invite by email): roster, reads, then the integrator rule, one WebID, Read and Append", async () => {
    integratorThere = true;
    const plan = await admin.planAhead(COLLECTIVE, OWNER);
    await admin.acceptAhead(COLLECTIVE, OWNER, INES, "ines", plan);
    expect(calls).toEqual([
      `roster ${COLLECTIVE.roster}`,
      `acl ${COLLECTIVE.roster} ${INES} read`,
      `acl ${POD}depots/ ${INES} read`,
      `acl ${POD}integrator/ ${INES} read,append`,
    ]);
    expect(admin.parseRosterEntries(rosterText, COLLECTIVE.roster, COLLECTIVE.group).nicks.get(INES)).toBe("ines");
  });

  it("skips the integrator rule, with no error, when there is no integrator/ folder", async () => {
    await admin.acceptAhead(COLLECTIVE, OWNER, INES, "ines", await admin.planAhead(COLLECTIVE, OWNER));
    expect(calls.some((c) => c.includes("integrator"))).toBe(false);
  });

  it("writes nothing, mail included, when integrator/ has no rules of its own", async () => {
    integratorThere = true;
    inherited = true;
    await expect(admin.planAhead(COLLECTIVE, OWNER)).rejects.toThrow(/access rules of its own/);
    expect(calls).toEqual([]);
  });

  it("accepting their request after an invite adds no roster line and repeats grants without widening them", async () => {
    integratorThere = true;
    await admin.acceptAhead(COLLECTIVE, OWNER, INES, "ines", await admin.planAhead(COLLECTIVE, OWNER));
    const after = rosterText;
    calls.length = 0;
    await admin.accept(COLLECTIVE, OWNER, join, ines(), "ines");
    expect(rosterText).toBe(after);
    expect(rosterText.split(INES).length - 1).toBe(2); // one foaf:member line, one foaf:nick line
    expect(calls).toEqual([
      `roster ${COLLECTIVE.roster}`,
      `acl ${COLLECTIVE.roster} ${INES} read`,
      `acl ${POD}depots/ ${INES} read`,
      `acl ${POD}integrator/ ${INES} read,append`,
      "send https://pod.example/ines/inbox/ Accept",
      `DELETE ${JOIN_URL}`,
    ]);
  });

  it("accepts someone when integrator/ has no rules of its own: the folder is left alone, and the outcome says so", async () => {
    integratorThere = true;
    ideasInherited = true;
    const out = await admin.accept(COLLECTIVE, OWNER, join, ines(), "ines");
    expect(out).toEqual({ answered: true, ideasSkipped: true });
    expect(calls.some((c) => c.includes("integrator"))).toBe(false);
    expect(calls.at(-1)).toBe(`DELETE ${JOIN_URL}`);
  });

  it("accepting again leaves more than Read and Append on the ideas folder as it was given", async () => {
    integratorThere = true;
    ideasAgents = [{ webId: INES, modes: ["read", "append", "write"] }];
    await admin.accept(COLLECTIVE, OWNER, join, ines(), "ines");
    expect(calls.some((c) => c.includes("integrator"))).toBe(false);
  });

  it("accepting gives the ideas folder to someone whose rule does not reach what is in it", async () => {
    integratorThere = true;
    ideasFolderOnly = true;
    ideasAgents = [{ webId: INES, modes: ["read", "append"] }];
    await admin.accept(COLLECTIVE, OWNER, join, ines(), "ines");
    expect(calls.some((c) => c.includes("integrator"))).toBe(true);
  });

  it("removing takes the ideas folder back too, before the roster; one without rules of its own is left alone", async () => {
    rosterText = admin.addMemberText(rosterText, COLLECTIVE.roster, COLLECTIVE.group, INES, "ines");
    const before = rosterText;
    integratorThere = true;
    await admin.removeMember(COLLECTIVE, OWNER, ines());
    const revoked = calls.indexOf(`acl ${POD}integrator/ ${INES} none`);
    expect(revoked).toBeGreaterThan(-1);
    expect(revoked).toBeLessThan(calls.indexOf(`roster ${COLLECTIVE.roster}`));
    calls.length = 0;
    rosterText = before;
    ideasInherited = true;
    await admin.removeMember(COLLECTIVE, OWNER, ines());
    expect(calls.some((c) => c.includes("integrator"))).toBe(false);
    expect(calls).toContain(`roster ${COLLECTIVE.roster}`);
  });

  it("says who cannot add to the ideas folder yet", async () => {
    rosterText = admin.addMemberText(rosterText, COLLECTIVE.roster, COLLECTIVE.group, INES, "ines");
    const roster = Promise.resolve(admin.parseRosterEntries(rosterText, COLLECTIVE.roster, COLLECTIVE.group));
    const missing = async () => (await admin.readMembers(COLLECTIVE, OWNER, [], roster)).find((m) => m.webId === INES)!.missing;
    expect(await missing()).not.toContain("integrator/");
    integratorThere = true;
    expect(await missing()).toContain("integrator/");
    ideasAgents = [{ webId: INES, modes: ["read"] }];
    expect(await missing()).toContain("integrator/");
    ideasAgents = [{ webId: INES, modes: ["read", "append"] }];
    expect(await missing()).not.toContain("integrator/");
    ideasAgents = [{ webId: INES, modes: ["read", "write"] }];
    expect(await missing()).not.toContain("integrator/");
  });

  it("accepts a member's agents with them: the member's grants first, then each agent's", async () => {
    await admin.accept(COLLECTIVE, OWNER, join, ines({ delegates: [INES_AGENT, "not a webid"] }), "ines");
    expect(calls).toEqual([
      `roster ${COLLECTIVE.roster}`,
      `acl ${COLLECTIVE.roster} ${INES} read`,
      `acl ${POD}depots/ ${INES} read`,
      `acl ${COLLECTIVE.roster} ${INES_AGENT} read`,
      `acl ${POD}depots/ ${INES_AGENT} read`,
      "send https://pod.example/ines/inbox/ Accept",
      `DELETE ${JOIN_URL}`,
    ]);
  });

  it("grants folder by folder: one write at a time on the same .acl, the person before their agents", async () => {
    const targets = ["https://pod.example/a/", "https://pod.example/b/", "https://pod.example/c/"];
    const seen: string[] = [];
    await admin.grantMemberReads(targets, OWNER, [INES, INES_AGENT], (done, total) => void seen.push(`${done}/${total}`));
    for (const t of targets) {
      expect(calls.indexOf(`acl ${t} ${INES} read`)).toBeLessThan(calls.indexOf(`acl ${t} ${INES_AGENT} read`));
    }
    expect(calls).toHaveLength(6);
    expect(seen).toEqual(["1/6", "2/6", "3/6", "4/6", "5/6", "6/6"]);
  });

  it("keeps the request when a grant fails, so accepting again finishes it", async () => {
    failAt = "acl";
    await expect(admin.accept(COLLECTIVE, OWNER, join, ines(), "ines")).rejects.toThrow();
    expect(calls.some((c) => c.startsWith("DELETE"))).toBe(false);
    failAt = null;
    calls.length = 0;
    await admin.accept(COLLECTIVE, OWNER, join, ines(), "ines");
    expect(admin.parseRosterEntries(rosterText, COLLECTIVE.roster, COLLECTIVE.group).members.filter((m) => m.webId === INES)).toHaveLength(1);
    expect(calls.at(-1)).toBe(`DELETE ${JOIN_URL}`);
  });

  it("writes nothing when an access rule is inherited", async () => {
    inherited = true;
    await expect(admin.accept(COLLECTIVE, OWNER, join, ines(), "ines")).rejects.toThrow(/access rules of its own/);
    expect(calls).toEqual([]);
  });

  it("accepts someone without an inbox, and says the answer was not sent", async () => {
    const out = await admin.accept(COLLECTIVE, OWNER, join, ines({ inbox: null }), "ines");
    expect(out.answered).toBe(false);
    expect(calls.some((c) => c.startsWith("send"))).toBe(false);
  });

  it("refuses: as:Reject, then deletes the request; the roster is untouched", async () => {
    await admin.refuse(COLLECTIVE, OWNER, join, ines());
    expect(calls).toEqual(["send https://pod.example/ines/inbox/ Reject", `DELETE ${JOIN_URL}`]);
  });

  it("removes: grants first, then the roster, then as:Remove", async () => {
    rosterText = admin.addMemberText(rosterText, COLLECTIVE.roster, COLLECTIVE.group, INES, "ines");
    await admin.removeMember(COLLECTIVE, OWNER, ines());
    expect(calls).toEqual([
      `acl ${COLLECTIVE.roster} ${INES} none`,
      `acl ${POD}depots/ ${INES} none`,
      `roster ${COLLECTIVE.roster}`,
      "send https://pod.example/ines/inbox/ Remove",
    ]);
  });

  // Membership only (no sc:feature sc:Sharing, solid-kit ADR 006 §7): the
  // pipeline's folders are not this collective's, even when its pod holds
  // one (depots/ exists here): the roster alone, in the same order.
  const MEMBERSHIP_ONLY = { ...COLLECTIVE, sharing: false as const, agent: undefined, suggestedFolder: undefined };

  it("accepts into a membership-only collective with Read on the roster alone", async () => {
    await admin.accept(MEMBERSHIP_ONLY, OWNER, join, ines({ delegates: [INES_AGENT] }), "ines");
    expect(calls).toEqual([
      `roster ${COLLECTIVE.roster}`,
      `acl ${COLLECTIVE.roster} ${INES} read`,
      `acl ${COLLECTIVE.roster} ${INES_AGENT} read`,
      "send https://pod.example/ines/inbox/ Accept",
      `DELETE ${JOIN_URL}`,
    ]);
  });

  it("removes from a membership-only collective: the roster's grants, then the roster", async () => {
    rosterText = admin.addMemberText(rosterText, COLLECTIVE.roster, COLLECTIVE.group, INES, "ines");
    await admin.removeMember(MEMBERSHIP_ONLY, OWNER, ines());
    expect(calls).toEqual([
      `acl ${COLLECTIVE.roster} ${INES} none`,
      `roster ${COLLECTIVE.roster}`,
      "send https://pod.example/ines/inbox/ Remove",
    ]);
  });

  it("removes a member's agents before the roster too", async () => {
    rosterText = admin.addMemberText(rosterText, COLLECTIVE.roster, COLLECTIVE.group, INES, "ines");
    await admin.removeMember(COLLECTIVE, OWNER, ines({ delegates: [INES_AGENT] }));
    expect(calls.slice(0, 5)).toEqual([
      `acl ${COLLECTIVE.roster} ${INES} none`,
      `acl ${POD}depots/ ${INES} none`,
      `acl ${COLLECTIVE.roster} ${INES_AGENT} none`,
      `acl ${POD}depots/ ${INES_AGENT} none`,
      `roster ${COLLECTIVE.roster}`,
    ]);
  });
});

describe("the collective's answer, read on the member's side", () => {
  const msg = (url: string, kind: string, target: string, summary: string | null = null) => ({
    url, type: "other" as const, rawType: NS.as + kind, actor: null, object: null, target, summary, published: null, problem: null,
  });

  it("is the latest refusal or removal aimed at that collective, with its reason", () => {
    const messages = [
      msg("r1", "Reject", COLLECTIVE.group, "first"),
      msg("x", "Reject", "https://other.example/config.ttl#o"),
      msg("a", "Accept", COLLECTIVE.group),
      msg("r2", "Remove", COLLECTIVE.group, "last"),
    ];
    expect(admin.answerFrom(messages, COLLECTIVE.group)).toEqual({ kind: "Remove", url: "r2", published: null, reason: "last" });
    expect(admin.answerFrom([msg("a", "Accept", COLLECTIVE.group)], COLLECTIVE.group)).toBeNull();
  });

  it("carries the admin's reason in the refusal, and leaves it out when there is none", () => {
    const { buildAnswer } = activity;
    const withReason = admin.parseActivity(buildAnswer("Reject", OWNER, JOIN_URL, COLLECTIVE.group, undefined, "  Plus de place.  "), JOIN_URL + "-r");
    expect(withReason.summary).toBe("Plus de place.");
    expect(admin.parseActivity(buildAnswer("Reject", OWNER, JOIN_URL, COLLECTIVE.group, undefined, "   "), JOIN_URL + "-r").summary).toBeNull();
    const removed = admin.parseActivity(activity.buildRemove(OWNER, INES, COLLECTIVE.group, undefined, "Plus actif."), JOIN_URL + "-x");
    expect(removed).toMatchObject({ rawType: NS.as + "Remove", summary: "Plus actif." });
  });
});
