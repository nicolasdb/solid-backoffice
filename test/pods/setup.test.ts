import { describe, it, expect, vi, inject } from "vitest";
import { current } from "./as";
import { createPerson, signIn, type Person } from "./accounts";
import type { SetupProgress } from "../../src/lib/setup";

vi.mock("../../src/lib/auth", () => ({
  authFetch: (input: RequestInfo | URL, init?: RequestInit) => current.fetch(input, init),
}));

const { setUpCollective, collectiveIri } = await import("../../src/lib/setup");
const { loadCollective, sendToInbox, buildJoin, profileEdits, updateOwnProfile } = await import("../../src/lib/collective");
const admin = await import("../../src/lib/admin");
const { turnOnSharing } = await import("../../src/lib/sharing-setup");
const { shareFolder } = await import("../../src/lib/sharing");

const base = inject("base");
const cast = inject("cast");

async function use(p: Person): Promise<void> {
  const session = await signIn(base, p);
  current.fetch = session.fetch.bind(session) as typeof fetch;
}
const as = async (role: keyof typeof cast) => use(cast[role]);
const status = async (url: string) => (await current.fetch(url)).status;
const anon = async (url: string) => (await fetch(url)).status;

/** An applicant declares the collective, asks to join; the owner accepts. */
async function admit(owner: Person, applicant: Person, slug: string): Promise<void> {
  await use(applicant);
  const group = collectiveIri(owner.pod, slug);
  await updateOwnProfile(applicant.webId, profileEdits.join(group));
  const c = await loadCollective(owner.pod + "collective.ttl");
  await sendToInbox(c.inbox, buildJoin(applicant.webId, group, null));
  await use(owner);
  const join = (await admin.readInbox(c)).find((m) => m.type === "Join" && m.actor === applicant.webId)!;
  expect(join).toBeDefined();
  const person = await admin.readPerson(applicant.webId);
  await admin.accept(c, owner.webId, join, person, applicant.name);
}

describe("setting up a collective (fresh pod)", () => {
  it("sharing: sets up, admits a member, applies the table's rules, and runs again as a no-op", async () => {
    const owner = await createPerson(base, "setupowner");
    const applicant = await createPerson(base, "setupapplicant");
    const choices = { slug: "setupco", name: "Setup Co", sharing: true, agent: cast.hsagent.webId, confronters: [cast.amina.webId] };

    await use(owner);
    await setUpCollective(owner.pod, owner.webId, choices);
    await admit(owner, applicant, "setupco"); // must not throw an acl-inherited error

    const members = owner.pod + "collective/members.ttl";
    await use(applicant);
    const res = await current.fetch(members);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain(applicant.webId);
    const readme = await current.fetch(owner.pod + "collective/README.md");
    expect(readme.status).toBe(200);
    expect(await readme.text()).toContain("Setup Co");

    await as("outsider");
    expect([401, 403]).toContain(await status(members));
    expect([401, 403]).toContain(await status(owner.pod + "collective/README.md"));

    expect(await anon(owner.pod + "collective.ttl")).toBe(200);
    expect(await anon(owner.pod + "collective/guide/")).toBe(200);
    expect(await anon(owner.pod + "collective/guide/README.md")).toBe(200);
    expect([401, 403]).toContain(await anon(owner.pod + "collective/"));
    expect([401, 403]).toContain(await anon(owner.pod + "collective/README.md"));

    await as("hsagent");
    const snaps = owner.pod + "collective/snapshots/";
    expect(await status(snaps)).toBe(200);
    const put = await current.fetch(snaps + "a.md", { method: "PUT", headers: { "Content-Type": "text/markdown" }, body: "# a\n" });
    expect(put.ok).toBe(true);

    await use(owner);
    const seen: SetupProgress[] = [];
    await setUpCollective(owner.pod, owner.webId, choices, (p) => seen.push(p));
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.filter((p) => p.changed).map((p) => p.step.label)).toEqual([]);
  });

  it("membership only: accept grants Read on collective/ and the member reads members.ttl", async () => {
    const owner = await createPerson(base, "setupowner2");
    const applicant = await createPerson(base, "setupapplicant2");
    await use(owner);
    await setUpCollective(owner.pod, owner.webId, { slug: "plain", name: "Plain", sharing: false });
    await admit(owner, applicant, "plain");

    await use(applicant);
    const res = await current.fetch(owner.pod + "collective/members.ttl");
    expect(res.status).toBe(200);
    expect(await res.text()).toContain(applicant.webId);

    // The owner's members list says so too: members.ttl follows collective/'s rules.
    await use(owner);
    const c = await loadCollective(owner.pod + "collective.ttl");
    const [member] = (await admin.readMembers(c, owner.webId, [])).filter((m) => m.webId === applicant.webId);
    expect(member).toMatchObject({ state: "member", canReadRoster: true, missing: [] });
  });

  it("turns sharing on later: the agent's folders, then members are offered sharing and can share", async () => {
    const owner = await createPerson(base, "turnonowner");
    const applicant = await createPerson(base, "turnonmember");
    const agent = cast.hsagent.webId;
    await use(owner);
    await setUpCollective(owner.pod, owner.webId, { slug: "turnon", name: "Turn On", sharing: false });
    await admit(owner, applicant, "turnon");

    const entry = owner.pod + "collective.ttl";
    const before = await (await current.fetch(entry)).text();
    await turnOnSharing(await loadCollective(entry), owner.webId, agent);
    const after = await (await current.fetch(entry)).text();
    expect(after.startsWith(before)).toBe(true); // nothing else in it changed
    expect(await anon(entry)).toBe(200); // still public

    // The member's side reads it from collective.ttl: sharing is offered.
    await use(applicant);
    const seen = await loadCollective(entry);
    expect(seen).toMatchObject({ sharing: true, agent });
    const folder = applicant.pod + "pool/";
    await shareFolder(folder, applicant.webId, applicant.pod, seen.agent!, []);
    expect(await status(owner.pod + "collective/members.ttl")).toBe(200); // the member keeps their Read

    await as("hsagent");
    expect(await status(folder)).toBe(200); // reads what the member shares
    expect(await status(owner.pod + "collective/members.ttl")).toBe(200);
    const put = await current.fetch(owner.pod + "collective/snapshots/a.md", { method: "PUT", headers: { "Content-Type": "text/markdown" }, body: "# a\n" });
    expect(put.ok).toBe(true);

    // Again: nothing to write.
    await use(owner);
    const changed: string[] = [];
    await turnOnSharing(await loadCollective(entry), owner.webId, agent, (p) => p.changed && changed.push(p.step.label));
    expect(changed).toEqual([]);
  });
});
