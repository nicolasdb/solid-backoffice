/**
 * Rules of its own that the server sends without a version tag (ETag): there is
 * no way to tell whether someone else changed them, so every write of rules is
 * refused, with the reason, and nothing is sent.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./auth", () => ({ authFetch: vi.fn() }));
import { forgetAclLocations, removeOwnRules, saveRawAcl, serializeAcl, setAccess, setAgentAccess, setPublicAccess } from "./acl";
import { authFetch } from "./auth";
import { forgetReads } from "./read";
import { addGrants, restoreRules, stopPlan, stopSharing, stopSharingAs } from "./sharing";

const POD = "https://pod.example/neil/";
const NOTES = POD + "notes/";
const OWNER = POD + "profile/card#me";
const AGENT = "https://pod.example/hs/agents/agent#me";
const ANA = "https://pod.example/ana/profile/card#me";
const rules = (url: string, agents: string[]) =>
  serializeAcl(url, url + ".acl", OWNER, { agents: agents.map((webId) => ({ webId, modes: ["read"] })), public: [], authenticated: [] });

let docs: Map<string, string>;
let sent: string[];

beforeEach(() => {
  docs = new Map([[POD + ".acl", rules(POD, [])], [NOTES + ".acl", rules(NOTES, [AGENT, ANA])]]);
  sent = [];
  forgetAclLocations();
  forgetReads();
  vi.mocked(authFetch).mockImplementation(async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (method === "HEAD") return new Response(null, { status: 200, headers: { Link: '<.acl>; rel="acl"' } });
    if (method !== "GET") {
      sent.push(`${method} ${url}`);
      // As a server does: `If-None-Match: *` is refused on what exists.
      if (new Headers(init?.headers).get("If-None-Match") === "*" && docs.has(url)) return new Response("", { status: 412 });
      return new Response(null, { status: 205 });
    }
    const text = docs.get(url);
    return text === undefined ? new Response("", { status: 404 }) : new Response(text, { status: 200 });
  });
});

const REFUSED = { code: "no-etag", message: expect.stringMatching(/not saved.*no version tag/) };

describe("rules that come without a version tag", () => {
  it.each(["keep", "follow", "only"] as const)("stop sharing, %s: refused, never reported as done", async (choice) => {
    const plan = await stopPlan(NOTES, OWNER, POD, AGENT, []);
    expect(plan.options.map((o) => o.choice)).toEqual(["keep", "follow", "only"]);
    await expect(stopSharingAs(plan, OWNER, choice)).rejects.toMatchObject(REFUSED);
    expect(sent).toEqual([]);
  });

  it("every other write of rules is refused too, for the same reason", async () => {
    const plan = await stopPlan(NOTES, OWNER, POD, AGENT, []);
    const next = { agents: [], public: [], authenticated: [] };
    const writes: [string, () => Promise<unknown>][] = [
      ["Undo", () => restoreRules(plan, OWNER, docs.get(NOTES + ".acl")!)],
      ["the panel", () => setAccess(NOTES, OWNER, next, null)],
      ["restore from parent", () => removeOwnRules(NOTES, null)],
      ["the technical rules", () => saveRawAcl(NOTES, OWNER, rules(NOTES, []), null)],
      ["anyone with the link", () => setPublicAccess(NOTES, OWNER, ["read"])],
      ["one agent", () => setAgentAccess(NOTES, OWNER, AGENT, [])],
      ["sharing", () => addGrants(NOTES, OWNER, POD, [{ webId: POD + "profile/claude#me", modes: ["read"] }])],
      ["stop sharing, at once", () => stopSharing(NOTES, OWNER, AGENT)],
    ];
    for (const [name, write] of writes) await expect(write(), name).rejects.toMatchObject(REFUSED);
    expect(sent).toEqual([]);
  });

  it("a folder with no rules of its own still has nothing to stop here", async () => {
    docs.delete(NOTES + ".acl");
    const plan = await stopPlan(NOTES, OWNER, POD, AGENT, []);
    await stopSharingAs(plan, OWNER, "keep");
    await restoreRules(plan, OWNER, null);
    expect(sent).toEqual([]);
  });
});
