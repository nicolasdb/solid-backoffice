/**
 * Undo after "Stop sharing" (docs/explanation/sharing.md): the rules go back
 * as they were written, only while they are still what the stop left.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./auth", () => ({ authFetch: vi.fn() }));
import { forgetAclLocations, sameAcl, serializeAcl, setAgentAccess } from "./acl";
import { authFetch } from "./auth";
import { restoreRules, stopPlan, stopSharingAs } from "./sharing";

const POD = "https://pod.example/neil/";
const NOTES = POD + "notes/";
const ACL = NOTES + ".acl";
const OWNER = POD + "profile/card#me";
const AGENT = "https://pod.example/hs/agents/agent#me";
const ANA = "https://pod.example/ana/profile/card#me";
const rules = (url: string, agents: string[]) =>
  serializeAcl(url, url + ".acl", OWNER, { agents: agents.map((webId) => ({ webId, modes: ["read"] })), public: [], authenticated: [] });

let docs: Map<string, { text: string; etag: string }>;
let tags: boolean;
/** Runs once, just before the next write reaches the server. */
let meanwhile: (() => void) | null;
/** Reads of this address fail this way. */
let failing: { url: string; how: "503" | "offline" } | null;
let version = 0;
const put = (url: string, text: string) => docs.set(url, { text, etag: `"v${++version}"` });

beforeEach(() => {
  docs = new Map();
  tags = true;
  meanwhile = null;
  failing = null;
  put(POD + ".acl", rules(POD, [ANA]));
  put(ACL, "# written by hand\n" + rules(NOTES, [AGENT, ANA]));
  forgetAclLocations();
  vi.mocked(authFetch).mockImplementation(async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (method === "HEAD") return new Response(null, { status: 200, headers: { Link: '<.acl>; rel="acl"' } });
    if (method === "GET") {
      if (failing?.url === url) {
        if (failing.how === "offline") throw new TypeError("Failed to fetch");
        return new Response("", { status: 503 });
      }
      const doc = docs.get(url);
      return doc ? new Response(doc.text, { status: 200, headers: tags ? { ETag: doc.etag } : {} }) : new Response("", { status: 404 });
    }
    const change = meanwhile;
    meanwhile = null;
    change?.();
    const headers = new Headers(init?.headers);
    const ifMatch = headers.get("If-Match");
    if (ifMatch && docs.get(url)?.etag !== ifMatch) return new Response("", { status: 412 });
    if (headers.get("If-None-Match") === "*" && docs.has(url)) return new Response("", { status: 412 });
    if (method === "DELETE") docs.delete(url);
    else put(url, String(init?.body));
    return new Response(null, { status: 205 });
  });
});

const stop = async (choice: "keep" | "follow" | "only") => {
  const plan = await stopPlan(NOTES, OWNER, POD, AGENT, []);
  return { plan, left: await stopSharingAs(plan, OWNER, choice) };
};
const SINCE = { code: "conflict", message: expect.stringMatching(/changed after you stopped sharing.*nothing was changed/) };

describe("Undo after Stop sharing", () => {
  it.each(["keep", "follow", "only"] as const)("%s: puts back what was written, to the letter", async (choice) => {
    const before = docs.get(ACL)!.text;
    const { plan, left } = await stop(choice);
    expect(docs.get(ACL)?.text ?? null).toBe(left);
    await restoreRules(plan, OWNER, left);
    expect(docs.get(ACL)!.text).toBe(before);
  });

  it("refuses when someone was removed since, and says why", async () => {
    const { plan, left } = await stop("keep");
    await setAgentAccess(NOTES, OWNER, ANA, []);
    const now = docs.get(ACL)!.text;
    await expect(restoreRules(plan, OWNER, left)).rejects.toMatchObject(SINCE);
    expect(docs.get(ACL)!.text).toBe(now);
  });

  it("refuses when someone was removed from the folder above it follows", async () => {
    const { plan, left } = await stop("follow");
    await setAgentAccess(POD, OWNER, ANA, []);
    await expect(restoreRules(plan, OWNER, left)).rejects.toMatchObject(SINCE);
    expect(docs.has(ACL)).toBe(false);
  });

  it("refuses when someone was removed above, though anyone may read there", async () => {
    const above = (agents: string[]) =>
      serializeAcl(POD, POD + ".acl", OWNER, { agents: agents.map((webId) => ({ webId, modes: ["read"] })), public: ["read"], authenticated: [] });
    put(POD + ".acl", above([ANA]));
    put(ACL, above([AGENT, ANA]));
    const { plan, left } = await stop("follow");
    put(POD + ".acl", above([]));
    await expect(restoreRules(plan, OWNER, left)).rejects.toMatchObject(SINCE);
    expect(docs.has(ACL)).toBe(false);
  });

  it("the folder above changed while Undo, or the stop, wrote: back to where it was", async () => {
    const before = docs.get(ACL)!.text;
    const plan = await stopPlan(NOTES, OWNER, POD, AGENT, []);
    meanwhile = () => put(POD + ".acl", rules(POD, [ANA, "https://pod.example/eve#me"]));
    await expect(stopSharingAs(plan, OWNER, "follow")).rejects.toMatchObject({ code: "conflict" });
    expect(docs.get(ACL)!.text).toBe(before);

    put(POD + ".acl", rules(POD, [ANA]));
    const again = await stop("follow");
    meanwhile = () => put(POD + ".acl", rules(POD, []));
    await expect(restoreRules(again.plan, OWNER, again.left)).rejects.toMatchObject(SINCE);
    expect(docs.has(ACL)).toBe(false);
  });

  it.each(["keep", "follow"] as const)("%s: refuses a change made between its read and its write", async (choice) => {
    const { plan, left } = await stop(choice);
    meanwhile = () => put(ACL, rules(NOTES, []));
    await expect(restoreRules(plan, OWNER, left)).rejects.toMatchObject(SINCE);
    expect(docs.get(ACL)!.text).toBe(rules(NOTES, []));
  });

  it.each(["503", "offline"] as const)("done, and said unchecked, when the folder above cannot be read again: %s", async (how) => {
    const before = docs.get(ACL)!.text;
    const plan = await stopPlan(NOTES, OWNER, POD, AGENT, []);
    meanwhile = () => (failing = { url: POD + ".acl", how });
    expect(await stopSharingAs(plan, OWNER, "follow")).toBeNull();
    expect(plan.unchecked).toBe(true);
    expect(docs.has(ACL)).toBe(false); // nothing taken back

    failing = null;
    meanwhile = () => (failing = { url: POD + ".acl", how });
    await restoreRules(plan, OWNER, null);
    expect(plan.unchecked).toBe(true);
    expect(docs.get(ACL)!.text).toBe(before);

    failing = null;
    await stopSharingAs(await stopPlan(NOTES, OWNER, POD, AGENT, []), OWNER, "keep");
    const { plan: checked } = await stop("only");
    expect(checked.unchecked).toBeFalsy();
  });

  it("the folder above changed, and its own rules cannot be read: still done, nothing taken back", async () => {
    const plan = await stopPlan(NOTES, OWNER, POD, AGENT, []);
    meanwhile = () => {
      put(POD + ".acl", rules(POD, []));
      failing = { url: ACL, how: "503" };
    };
    expect(await stopSharingAs(plan, OWNER, "follow")).toBeNull();
    expect(plan.unchecked).toBe(true);
    expect(docs.has(ACL)).toBe(false);
  });

  it("refuses without a version tag", async () => {
    const { plan, left } = await stop("keep");
    tags = false;
    await expect(restoreRules(plan, OWNER, left)).rejects.toMatchObject({ code: "no-etag" });
    expect(docs.get(ACL)!.text).toBe(left);
  });

  it("does not follow the folder above when it changed since the question", async () => {
    const plan = await stopPlan(NOTES, OWNER, POD, AGENT, []);
    put(POD + ".acl", rules(POD, [ANA, "https://pod.example/eve#me"]));
    await expect(stopSharingAs(plan, OWNER, "follow")).rejects.toMatchObject({ code: "conflict" });
    expect(docs.has(ACL)).toBe(true);
  });

  it("the same rules laid out another way are still the same", () => {
    const text = rules(NOTES, [ANA]);
    expect(sameAcl(text, text.replace(/\n\s*/g, " "), ACL)).toBe(true);
    expect(sameAcl(text, rules(NOTES, []), ACL)).toBe(false);
    expect(sameAcl(text, "not turtle", ACL)).toBe(false);
  });
});
