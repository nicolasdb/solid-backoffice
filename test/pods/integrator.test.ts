import { describe, it, expect, vi, inject } from "vitest";
import { current, actAs } from "./as";

vi.mock("../../src/lib/auth", () => ({
  authFetch: (input: RequestInfo | URL, init?: RequestInit) => current.fetch(input, init),
}));

const { loadCollective, sendToInbox, buildJoin } = await import("../../src/lib/collective");
const { getAccess } = await import("../../src/lib/acl");
const admin = await import("../../src/lib/admin");

const cast = inject("cast");
const pod = cast.ideas.pod;
const ideas = pod + "integrator/ideas/";
const post = (url: string, body = '{"title":"A first idea"}') =>
  current.fetch(url, { method: "POST", headers: { "Content-Type": "application/json", Slug: "idea1.json" }, body });

/** Inès asks to join and the owner accepts, as the screen does it. */
async function joinAndAccept() {
  const c = await loadCollective(pod + "config.ttl");
  await actAs("ines");
  await sendToInbox(c.inbox, buildJoin(cast.ines.webId, c.group, "Inès"));
  await actAs("ideas");
  const join = (await admin.readInbox(c)).find((m) => m.type === "Join" && m.actor === cast.ines.webId)!;
  await admin.accept(c, cast.ideas.webId, join, await admin.readPerson(cast.ines.webId), "ines");
}

/**
 * The integrator rule against a real server: Read and Append for the accepted
 * WebID, so a member adds rows (POST) and reads them, and can neither replace
 * nor delete.
 */
describe("the integrator/ folder, with an accepted member", () => {
  let created = "";

  it("accepting gives Read+Append on integrator/ to that WebID only", async () => {
    await joinAndAccept();
    const rules = await getAccess(pod + "integrator/", cast.ideas.webId);
    expect(rules.agents.filter((a) => a.webId === cast.ines.webId)).toEqual([{ webId: cast.ines.webId, modes: ["read", "append"] }]);
    expect(rules.public).toEqual([]);
    expect(rules.authenticated).toEqual([]);
  });

  it("is idempotent: accepting again changes no rule", async () => {
    await actAs("ideas");
    const before = await (await current.fetch(pod + "integrator/.acl")).text();
    await joinAndAccept();
    expect(await (await current.fetch(pod + "integrator/.acl")).text()).toBe(before);
    const roster = await (await current.fetch(pod + "membres.ttl")).text();
    expect(roster.split(cast.ines.webId).length - 1).toBe(2); // one member line, one nick line
  });

  it("lets the member POST a JSON row into ideas/ with Append alone, and read it back", async () => {
    await actAs("ines");
    const res = await post(ideas);
    console.info(`POST ideas/ as member (Read+Append): ${res.status}`);
    expect([201, 205]).toContain(res.status);
    created = new URL(res.headers.get("location")!, ideas).href;
    const read = await current.fetch(created);
    expect(read.status).toBe(200);
    expect(await read.json()).toEqual({ title: "A first idea" });
  });

  it("refuses a non-member: 403 on POST and on reading", async () => {
    await actAs("outsider");
    const res = await post(ideas);
    console.info(`POST ideas/ as non-member: ${res.status}`);
    expect(res.status).toBe(403);
    expect((await current.fetch(created)).status).toBe(403);
  });

  it("does not let the member replace or delete an existing row", async () => {
    await actAs("ines");
    const put = await current.fetch(created, { method: "PUT", headers: { "Content-Type": "application/json" }, body: "{}" });
    console.info(`PUT existing row as member: ${put.status}`);
    expect(put.status).toBe(403);
    const del = await current.fetch(created, { method: "DELETE" });
    console.info(`DELETE existing row as member: ${del.status}`);
    expect(del.status).toBe(403);
    expect((await current.fetch(created)).status).toBe(200);
  });

  it("takes the folder back when the member is removed: no more reading, no more adding", async () => {
    await actAs("ideas");
    const c = await loadCollective(pod + "config.ttl");
    await admin.removeMember(c, cast.ideas.webId, { webId: cast.ines.webId, profile: null, problem: null });
    await actAs("ines");
    expect((await current.fetch(created)).status).toBe(403);
    expect((await post(ideas)).status).toBe(403);
  });
});
