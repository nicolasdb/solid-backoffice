import { describe, it, expect, vi, inject, beforeEach } from "vitest";
import { current, actAs, signOut } from "./as";

vi.mock("../../src/lib/auth", () => ({
  authFetch: (input: RequestInfo | URL, init?: RequestInit) => current.fetch(input, init),
}));

const { loadDraft, rulesOf } = await import("../../src/access-panel");
const { whoCanOpen, whyNot } = await import("../../src/who-opens");
const { forgetReads } = await import("../../src/lib/read");
const { forgetAclLocations, setAccess } = await import("../../src/lib/acl");

const cast = inject("cast");
const { amina, ines, neil, hsagent, outsider } = cast;
const ACL = "@prefix acl: <http://www.w3.org/ns/auth/acl#>. @prefix foaf: <http://xmlns.com/foaf/0.1/>.\n";
const OTHERS = ["ines", "neil", "hsagent", "outsider"] as const;

/** What the message says, as Amina reads it. */
async function said(url: string): Promise<string> {
  forgetReads();
  forgetAclLocations();
  await actAs("amina");
  const label = (webId: string) => OTHERS.find((r) => cast[r].webId === webId) ?? webId;
  return loadDraft(url, amina.webId, amina.pod).then((d) => whoCanOpen(d, amina.webId, label).words, (err) => whyNot(err).words);
}

/** Who really opens it: each account in turn, then signed out. */
async function opens(url: string): Promise<string[]> {
  const can: string[] = [];
  for (const role of OTHERS) {
    await actAs(role);
    if ((await current.fetch(url)).ok) can.push(role);
  }
  signOut();
  if ((await fetch(url)).ok) can.push("signed out");
  return can;
}

/** The message, on a real server, against who can really open the item (4b). */
describe("who can open a copied link", () => {
  const folder = amina.pod + "sent/";
  const file = folder + "plan.md";
  const put = async (url: string, body: string, type = "text/turtle") => {
    const res = await current.fetch(url, { method: "PUT", headers: { "Content-Type": type }, body });
    expect(res.ok).toBe(true);
  };
  const rules = (target: string, container: boolean, grants: string[]) => {
    const on = `acl:accessTo <${target}>${container ? `; acl:default <${target}>` : ""}`;
    return ACL + [`acl:agent <${amina.webId}>; acl:mode acl:Read, acl:Write, acl:Control`, ...grants]
      .map((g, i) => `<#r${i}> a acl:Authorization; ${on}; ${g}.`).join("\n");
  };
  const read = (p: { webId: string }) => `acl:agent <${p.webId}>; acl:mode acl:Read`;

  beforeEach(async () => {
    await actAs("amina");
    await put(file, "# Plan\n", "text/markdown");
    await current.fetch(file + ".acl", { method: "DELETE" });
  });

  it.each<[string[], string, string[]]>([
    [[], "Only you can open this.", []],
    [[read(ines)], "Only you and ines can open this.", ["ines"]],
    [[read(ines), read(hsagent)], "Only you, ines and hsagent can open this.", ["ines", "hsagent"]],
    [[read(ines), read(neil), read(hsagent), read(outsider)], "Only you and 4 others can open this.", [...OTHERS]],
    [["acl:agentClass foaf:Agent; acl:mode acl:Read"], "Anyone with the link can open this.", [...OTHERS, "signed out"]],
    [["acl:agentClass acl:AuthenticatedAgent; acl:mode acl:Read"], "Anyone signed in can open this, with any account.", [...OTHERS]],
    [[`acl:agent <${ines.webId}>; acl:mode acl:Append, acl:Write`, `acl:agent <${neil.webId}>; acl:mode acl:Control`, "acl:agentClass foaf:Agent; acl:mode acl:Append"], "Only you can open this.", []],
  ])("%s", async (grants, words, readers) => {
    await put(folder + ".acl", rules("./", true, grants));
    for (const url of [folder, file]) {
      expect(await said(url)).toBe(words);
      expect(await opens(url)).toEqual(readers);
    }
    // Rules of its own win over the folder's.
    await actAs("amina");
    await put(file + ".acl", rules("plan.md", false, [read(neil)]));
    expect(await said(file)).toBe("Only you and neil can open this.");
    expect(await opens(file)).toEqual(["neil"]);
  });

  it("does not take a public pod root for public contents", async () => {
    expect(await said(amina.pod)).toBe((await opens(amina.pod)).includes("signed out") ? "Anyone with the link can open this." : "Only you can open this.");
    const inside = amina.pod + "projects/readme.md";
    expect(await said(inside)).toBe("Only you can open this.");
    expect(await opens(inside)).toEqual([]);
  });

  it("never says you can open what your own rules do not let you read", async () => {
    const mine = async (url: string) => (await actAs("amina"), (await current.fetch(url)).ok);
    const noRead = (grants: string[]) => rules("./", true, grants).replace("acl:Read, acl:Write, acl:Control", "acl:Control");
    await put(folder + ".acl", noRead([read(ines)]));
    for (const url of [folder, file]) {
      expect(await said(url)).toBe("This app cannot tell who can open this.");
      expect(await mine(url)).toBe(false);
    }
    await actAs("amina");
    await put(folder + ".acl", noRead(["acl:agentClass foaf:Agent; acl:mode acl:Read"]));
    for (const url of [folder, file]) {
      expect(await said(url)).toBe("Anyone with the link can open this.");
      expect(await mine(url)).toBe(true);
    }
    await actAs("amina");
    await put(folder + ".acl", rules("./", true, []));
  });

  it("does not take a class written as a person for a reader", async () => {
    await put(folder + ".acl", rules("./", true, ["acl:agent foaf:Agent; acl:mode acl:Read"]));
    expect(await said(folder)).toBe("This app cannot tell who can open this.");
    expect(await opens(folder)).toEqual([]);
  });

  it.each([
    ['acl:agentClass "http://xmlns.com/foaf/0.1/Agent"'],
    ['acl:agentClass "http://www.w3.org/ns/auth/acl#AuthenticatedAgent"'],
    [`acl:agent "${ines.webId}"`],
    [`acl:agent (<${ines.webId}> <${neil.webId}>)`],
  ])("a grant the server gives to nobody stays one: %s", async (who) => {
    await put(folder + ".acl", rules("./", true, [`${who}; acl:mode acl:Read`]));
    for (const url of [folder, file]) {
      expect(await said(url)).toBe("This app cannot tell who can open this.");
      expect(await opens(url)).toEqual([]);
    }
    await actAs("amina");
    const draft = await loadDraft(folder, amina.webId, amina.pod);
    expect(draft.locked).toBeTruthy();
    await expect(setAccess(folder, amina.webId, rulesOf(draft), draft.basedOn)).rejects.toThrow(/does not understand/);
    expect(await opens(folder)).toEqual([]);
  });

  it("cannot tell with a group, nor about rules it may not read", async () => {
    await put(folder + ".acl", rules("./", true, [`acl:agentGroup <${amina.pod}team#us>; acl:mode acl:Read`]));
    expect(await said(file)).toBe("This app cannot tell who can open this.");
    // Shared with Amina, on the network's pod: she reads it, not its rules.
    const theirs = cast.network.pod + "shared/";
    forgetReads();
    await actAs("amina");
    expect((await current.fetch(theirs)).ok).toBe(true);
    expect(await loadDraft(theirs, amina.webId, cast.network.pod).then(() => "read", (err) => whyNot(err).words)).toBe("This app cannot tell who can open this.");
  });
});
