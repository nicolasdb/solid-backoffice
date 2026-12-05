import { describe, it, expect, vi, inject } from "vitest";
import { current, actAs } from "./as";
import type { InboxMessage } from "../../src/lib/admin";

vi.mock("../../src/lib/auth", () => ({
  authFetch: (input: RequestInfo | URL, init?: RequestInit) => current.fetch(input, init),
}));

const { loadCollective, isListed, membershipState, sendToInbox, buildJoin, profileEdits, updateOwnProfile } =
  await import("../../src/lib/collective");
const admin = await import("../../src/lib/admin");
const { dropNoteCheck } = admin;
const { canMove, moveCollective, dropForwardingNote } = await import("../../src/lib/relayout");
const { tellMembers, followMove } = await import("../../src/lib/follow-move");
const { findRunCollective, forwardingTarget } = await import("../../src/lib/collective");

const cast = inject("cast");
const hsConfig = cast.hyperscope.pod + "config.ttl";
const owner = cast.hyperscope.webId;

const status = async (url: string) => (await current.fetch(url)).status;

async function inboxOf(role: "ines"): Promise<InboxMessage[]> {
  const listing = await (await current.fetch(cast[role].pod + "inbox/", { headers: { Accept: "text/turtle" } })).text();
  const urls = admin.parseInboxListing(listing, cast[role].pod + "inbox/");
  return Promise.all(urls.map(async (u) => admin.parseActivity(await (await current.fetch(u)).text(), u)));
}

/**
 * J3 and J5 (admin side), in order: the collective reads Inès's request,
 * accepts it, sees her from both sides, then removes her. The file runs as one
 * story because each step starts from the pods the previous one left.
 */
describe("the collective answers requests (J3)", () => {
  it("reads the inbox as the collective: Inès's request, and a message it does not understand", async () => {
    await actAs("outsider");
    const hs = await loadCollective(hsConfig);
    await current.fetch(hs.inbox, { method: "POST", headers: { "Content-Type": "text/plain" }, body: "hello?" });

    await actAs("hyperscope");
    const messages = await admin.readInbox(hs);
    const join = messages.find((m) => m.type === "Join" && m.actor === cast.ines.webId);
    expect(join).toMatchObject({ object: hs.group, summary: "Inès asks to join." });
    expect(messages.some((m) => m.type === "other" && m.problem)).toBe(true);
  });

  it("checks each requester's own profile, and flags a request it does not back", async () => {
    await actAs("outsider");
    const hs = await loadCollective(hsConfig);
    await sendToInbox(hs.inbox, buildJoin(cast.outsider.webId, hs.group, null));

    await actAs("hyperscope");
    const messages = await admin.readInbox(hs);
    const joinOf = (webId: string) => messages.find((m) => m.type === "Join" && m.actor === webId)!;
    const ines = await admin.readPerson(cast.ines.webId);
    expect(ines.profile).toMatchObject({ name: "Inès", inbox: cast.ines.pod + "inbox/" });
    expect(admin.requestFlags(joinOf(cast.ines.webId), ines, hs)).toEqual([]);
    const outsider = await admin.readPerson(cast.outsider.webId);
    expect(admin.requestFlags(joinOf(cast.outsider.webId), outsider, hs)[0]).toMatch(/does not say/);
  });

  it("accepts Inès: listed, able to read the roster, answered, request gone", async () => {
    // Inès declares an agent first. Any account that can sign in stands in for it here.
    await actAs("ines");
    await updateOwnProfile(cast.ines.webId, profileEdits.addDelegate(cast.network.webId));
    await actAs("network");
    expect(await status(cast.hyperscope.pod + "membres.ttl")).toBe(403);

    await actAs("hyperscope");
    await actAs("hyperscope");
    const hs = await loadCollective(hsConfig);
    const join = (await admin.readInbox(hs)).find((m) => m.type === "Join" && m.actor === cast.ines.webId)!;
    const person = await admin.readPerson(cast.ines.webId);
    const out = await admin.accept(hs, owner, join, person, admin.suggestNick(person));
    expect(out.answered).toBe(true);
    expect(await status(join.url)).toBe(404);
    const { members } = await admin.readRoster(hs);
    expect(members).toContainEqual({ webId: cast.ines.webId, nick: "ines" });

    await actAs("ines");
    expect(await isListed(hs, cast.ines.webId)).toBe(true);
    expect(membershipState(true, true)).toBe("member");
    const answer = (await inboxOf("ines")).find((m) => m.rawType?.endsWith("Accept"));
    expect(answer).toMatchObject({ actor: owner, object: join.url, target: hs.group });

    // Her agent reads what she reads: in the pod, and so in the collective's graph.
    await actAs("network");
    expect(await status(hs.roster)).toBe(200);
  });

  it("refuses the outsider: request gone, roster untouched, no inbox to answer", async () => {
    await actAs("hyperscope");
    const hs = await loadCollective(hsConfig);
    const join = (await admin.readInbox(hs)).find((m) => m.type === "Join" && m.actor === cast.outsider.webId)!;
    const out = await admin.refuse(hs, owner, join, await admin.readPerson(cast.outsider.webId));
    expect(out.answered).toBe(false);
    expect(await status(join.url)).toBe(404);
    expect((await admin.readRoster(hs)).members.map((m) => m.webId)).not.toContain(cast.outsider.webId);
  });
});

describe("members, from both sides", () => {
  it("shows Amina and Inès as members who can read the roster, and Amina's announcement", async () => {
    await actAs("amina");
    const hs = await loadCollective(hsConfig);
    const { buildAnnounce } = await import("../../src/lib/activity");
    await sendToInbox(hs.inbox, buildAnnounce(cast.amina.webId, cast.amina.pod + "output2/hyperscope/", hs.group));

    await actAs("hyperscope");
    const members = await admin.readMembers(hs, owner, await admin.readInbox(hs));
    const amina = members.find((m) => m.webId === cast.amina.webId)!;
    expect(amina).toMatchObject({ state: "member", nick: "amina", canReadRoster: true });
    expect(amina.announced).toContain(cast.amina.pod + "output2/hyperscope/");
    expect(members.find((m) => m.webId === cast.ines.webId)).toMatchObject({ state: "member", canReadRoster: true, missing: [] });

    // An agent Inès declares after acceptance cannot read yet, and the table says where.
    await actAs("ines");
    await updateOwnProfile(cast.ines.webId, profileEdits.addDelegate(cast.outsider.webId));
    await actAs("hyperscope");
    const later = await admin.readMembers(hs, owner, []);
    expect(later.find((m) => m.webId === cast.ines.webId)!.missing).toEqual(["membres.ttl"]);
    await actAs("ines");
    await updateOwnProfile(cast.ines.webId, profileEdits.removeDelegate(cast.outsider.webId));

    // Amina stops sharing: the Undo reaches the inbox, and the folder leaves "Shares".
    await actAs("amina");
    const { buildUndoAnnounce } = await import("../../src/lib/activity");
    await new Promise((r) => setTimeout(r, 5)); // a later "published"
    await sendToInbox(hs.inbox, buildUndoAnnounce(cast.amina.webId, cast.amina.pod + "output2/hyperscope/", hs.group));
    await actAs("hyperscope");
    const inbox = await admin.readInbox(hs);
    expect(inbox.some((m) => m.type === "Undo" && m.actor === cast.amina.webId)).toBe(true);
    const after = await admin.readMembers(hs, owner, inbox);
    expect(after.find((m) => m.webId === cast.amina.webId)!.announced).toEqual([]);
  });

  it("shows a member whose profile no longer declares it as left", async () => {
    await actAs("ines");
    const hs = await loadCollective(hsConfig);
    await updateOwnProfile(cast.ines.webId, profileEdits.leave(hs.group));
    await actAs("hyperscope");
    const members = await admin.readMembers(hs, owner, []);
    expect(members.find((m) => m.webId === cast.ines.webId)?.state).toBe("left");

    await actAs("ines");
    await updateOwnProfile(cast.ines.webId, profileEdits.join(hs.group));
  });
});

describe("removing a member (J5, admin side)", () => {
  it("revokes Inès's Read, unlists her, keeps her nick, and tells her", async () => {
    await actAs("hyperscope");
    const hs = await loadCollective(hsConfig);
    const out = await admin.removeMember(hs, owner, await admin.readPerson(cast.ines.webId));
    expect(out.answered).toBe(true);
    const { members, nicks } = await admin.readRoster(hs);
    expect(members.map((m) => m.webId)).not.toContain(cast.ines.webId);
    expect(nicks.get(cast.ines.webId)).toBe("ines");

    await actAs("network");
    expect(await status(hs.roster)).toBe(403); // her agent's Read goes with hers

    await actAs("ines");
    expect(await status(hs.roster)).toBe(403);
    // Her side still declares it and cannot read the roster: pending, never refused.
    expect(membershipState(true, await isListed(hs, cast.ines.webId))).toBe("pending");
    expect((await inboxOf("ines")).some((m) => m.rawType?.endsWith("Remove"))).toBe(true);
    // What her side shows instead of "pending": the removal, found in her own inbox.
    expect(admin.answerFrom(await admin.readInboxAt(cast.ines.pod + "inbox/"), hs.group)).toMatchObject({ kind: "Remove" });
    await updateOwnProfile(cast.ines.webId, profileEdits.removeDelegate(cast.network.webId)); // the cast as it was
  });
});

/**
 * A membership-only collective in the new namespace (solid-kit ADR 006 §7):
 * join and accept grant Read on the roster alone, even with a principles/
 * holding rules of its own on its pod. The outsider stands in for a newcomer
 * and leaves the cast as it was.
 */
describe("a membership-only collective (sc:, no sc:Sharing)", () => {
  const ofConfig = cast.openfab.pod + "config.ttl";
  const ofOwner = cast.openfab.webId;

  it("reads as membership only, with no agent and nothing to share", async () => {
    await actAs("outsider");
    const of = await loadCollective(ofConfig);
    expect(of).toMatchObject({ name: "OpenFab", group: ofConfig + "#openfab", sharing: false });
    expect(of.agent).toBeUndefined();
    expect(of.suggestedFolder).toBeUndefined();
  });

  it("accepts a newcomer with Read on the roster only, then removes them", async () => {
    await actAs("outsider");
    const of = await loadCollective(ofConfig);
    await updateOwnProfile(cast.outsider.webId, profileEdits.join(of.group));
    await sendToInbox(of.inbox, buildJoin(cast.outsider.webId, of.group, null));
    expect(await isListed(of, cast.outsider.webId)).toBeNull();

    await actAs("openfab");
    const join = (await admin.readInbox(of)).find((m) => m.type === "Join" && m.actor === cast.outsider.webId)!;
    const person = await admin.readPerson(cast.outsider.webId);
    expect(admin.requestFlags(join, person, of)).toEqual([]);
    expect(await admin.memberReadTargets(of, ofOwner)).toEqual([of.roster]);
    await admin.accept(of, ofOwner, join, person, "outsider");
    const [member] = await admin.readMembers(of, ofOwner, []);
    expect(member).toMatchObject({ webId: cast.outsider.webId, state: "member", canReadRoster: true, missing: [] });

    await actAs("outsider");
    expect(await isListed(of, cast.outsider.webId)).toBe(true);
    expect(await status(cast.openfab.pod + "principles/charter.md")).toBe(403);

    await actAs("openfab");
    await admin.removeMember(of, ofOwner, await admin.readPerson(cast.outsider.webId));
    await actAs("outsider");
    expect(await status(of.roster)).toBe(403);
    await updateOwnProfile(cast.outsider.webId, profileEdits.leave(of.group)); // the cast as it was
  });

  // Last on OpenFab: it leaves the pod in the new layout (ADR 006 §10, step 7).
  it("moves to its own folder with one accepted member, who still reads the roster and counts as a member", async () => {
    const pod = cast.openfab.pod;
    await actAs("outsider");
    const before = await loadCollective(ofConfig);
    await updateOwnProfile(cast.outsider.webId, profileEdits.join(before.group));
    await sendToInbox(before.inbox, buildJoin(cast.outsider.webId, before.group, null));
    await actAs("openfab");
    const join = (await admin.readInbox(before)).find((m) => m.type === "Join" && m.actor === cast.outsider.webId)!;
    await admin.accept(before, ofOwner, join, await admin.readPerson(cast.outsider.webId), "outsider");

    expect(await canMove(before)).toEqual({ ok: true });
    const { collective: moved } = await moveCollective(before, ofOwner);
    expect(moved).toMatchObject({ configUrl: pod + "collective.ttl", group: pod + "collective.ttl#openfab", movedFrom: before.group });

    const run = await findRunCollective(pod);
    expect(run).toMatchObject({ configUrl: pod + "collective.ttl", layout: "collective", movedFrom: before.group });
    const note = await (await current.fetch(ofConfig)).text();
    expect(forwardingTarget(note, ofConfig, before.group)).toBe(moved.group);
    expect(await status(pod + "membres.ttl")).toBe(404);
    expect(await status(pod + "principles/")).toBe(404);
    const told = await tellMembers(moved, ofOwner);
    expect([...told.told, ...told.noInbox]).toContain(cast.outsider.webId);
    expect(told.failed).toEqual([]);

    await actAs("outsider");
    expect(await status(ofConfig)).toBe(200); // the note stays public
    expect(await isListed(moved, cast.outsider.webId)).toBe(true);
    expect(await status(pod + "collective/principles/charter.md")).toBe(403); // its own rules moved with it
    const followed = await loadCollective(before.group);
    expect(followed.movedFrom).toBe(before.group);
    expect(admin.memberState(await admin.readPerson(cast.outsider.webId), followed)).toBe("member");
    // The member follows; then every profile names the new address and the note can go.
    await followMove(cast.outsider.webId, cast.outsider.pod, before.group, moved.group);
    await actAs("openfab");
    const ready = await admin.readMembers(run!, ofOwner, [], undefined);
    expect(dropNoteCheck(run!, ofOwner, ready)).toEqual({ ok: true });
    await dropForwardingNote(run!);
    expect(await status(ofConfig)).toBe(404);
    const after = await findRunCollective(pod);
    expect(after).toMatchObject({ configUrl: pod + "collective.ttl", layout: "collective", group: moved.group });
    expect(after!.movedFrom).toBeUndefined();
    await actAs("outsider");
    expect(await isListed(moved, cast.outsider.webId)).toBe(true);
    await updateOwnProfile(cast.outsider.webId, profileEdits.leave(moved.group)); // the cast as it was
  });
});
