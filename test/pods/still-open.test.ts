/**
 * After a folder is closed: the items the app names as still open, against
 * what each reader can really do on the server. On both layouts a provider
 * may use: pods as folders of one host, and each pod on a host of its own.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";
import { createPerson, signIn, type Person } from "./accounts";
import { current } from "./as";
import { startServer, type Server } from "./server";

vi.mock("../../src/lib/auth", () => ({
  authFetch: (input: RequestInfo | URL, init?: RequestInit) => current.fetch(input, init),
}));

const { forgetAclLocations } = await import("../../src/lib/acl");
const { forgetReads } = await import("../../src/lib/read");
const { stillOpen } = await import("../../src/lib/still-open");
const { loadDraft, saveDraft, savedRules } = await import("../../src/access-panel");
const { stopPlan, stopSharingAs } = await import("../../src/lib/sharing");

const PUBLIC = "acl:agentClass <http://xmlns.com/foaf/0.1/Agent>";
const SIGNED_IN = "acl:agentClass acl:AuthenticatedAgent";
type Grant = [who: string, modes: string, where?: "here"];

for (const layout of ["folders", "hosts"]) {
  describe(layout === "folders" ? "pods as folders" : "each pod on its own host", () => {
    let server: Server | null = null;
    let owner: Person;
    let agent: string;
    let person: string;
    const readers: Record<string, typeof fetch> = {};

    beforeAll(async () => {
      let base = inject("base");
      let who: Person[];
      if (layout === "folders") {
        const cast = inject("cast");
        who = [cast.amina, cast.hsagent, cast.ines, cast.outsider];
      } else {
        server = await startServer(Number(process.env.PODS_PORT ?? 3456) + 1, "test/pods/subdomains.json");
        base = server.base;
        who = [];
        for (const name of ["amina", "hsagent", "ines", "outsider"]) who.push(await createPerson(base, name));
        expect(who[0].pod).toBe(base.replace("//", "//amina."));
      }
      const sessions = await Promise.all(who.map((p) => signIn(base, p)));
      const fetches = sessions.map((s) => s.fetch.bind(s) as typeof fetch);
      owner = who[0];
      [agent, person] = [who[1].webId, who[2].webId];
      current.fetch = fetches[0];
      Object.assign(readers, { public: (...a: Parameters<typeof fetch>) => fetch(...a), [agent]: fetches[1], [person]: fetches[2], authenticated: fetches[3] });
    });
    afterAll(() => server?.stop());
    beforeEach(() => {
      forgetReads();
      forgetAclLocations();
    });

    const named = (webId: string) => `acl:agent <${webId}>`;
    async function put(url: string, body: string, type = "text/turtle"): Promise<void> {
      const res = await current.fetch(url, { method: "PUT", headers: { "Content-Type": type }, body });
      if (!res.ok) throw new Error(`PUT ${url}: ${res.status}`);
    }
    async function rules(url: string, ...grants: Grant[]): Promise<void> {
      const all: Grant[] = [[named(owner.webId), "Read Write Control"], ...grants];
      await put(url + ".acl", ["@prefix acl: <http://www.w3.org/ns/auth/acl#>.", ...all.map(([to, modes, where], i) =>
        `<#g${i}> a acl:Authorization; ${to}; acl:accessTo <${url}>; ${url.endsWith("/") && !where ? `acl:default <${url}>; ` : ""}acl:mode ${modes.split(" ").map((m) => "acl:" + m).join(", ")}.`)].join("\n"));
    }

    const files = ["follows.md", "anyone.md", "agent.md", "odd%20name%20%C3%A9%26.md", "group.md", "signed.md",
      "w-anyone.md", "w-person.md", "both.md", "list/in.md", "sub/in.md", "sub/closed.md", "sub/deep/person.md"];
    let count = 0;
    async function make(...grants: Grant[]): Promise<string> {
      const folder = `${owner.pod}still-${++count}/`;
      await Promise.all(files.map((f) => put(folder + f, "x", "text/plain")));
      await rules(folder, ...grants);
      await rules(folder + "anyone.md", [PUBLIC, "Read"]);
      await rules(folder + "agent.md", [named(agent), "Read Write"]);
      await rules(folder + files[3], [named(agent), "Read"]);
      await rules(folder + "signed.md", [SIGNED_IN, "Read"]);
      await rules(folder + "w-anyone.md", [PUBLIC, "Write"]);
      await rules(folder + "w-person.md", [named(person), "Write"]);
      await rules(folder + "both.md", [PUBLIC, "Read"], [named(person), "Read Write"]);
      await rules(folder + "list/", [PUBLIC, "Read", "here"]);
      await rules(folder + "sub/", [PUBLIC, "Read"]);
      await rules(folder + "sub/closed.md");
      await rules(folder + "sub/deep/person.md", [named(person), "Read"]);
      await put(folder + "group.md.acl", `@prefix acl: <http://www.w3.org/ns/auth/acl#>.
<#o> a acl:Authorization; ${named(owner.webId)}; acl:accessTo <${folder}group.md>; acl:mode acl:Read, acl:Control.
<#g> a acl:Authorization; acl:agentGroup <${owner.pod}group.ttl#us>; acl:accessTo <${folder}group.md>; acl:mode acl:Read.`);
      return folder;
    }
    /** The files each reader can really read, or replace. */
    async function really(folder: string, who: string, mode: "read" | "write" = "read"): Promise<string[]> {
      const read = await Promise.all(files.map(async (f) => {
        const res = await readers[who](folder + f, mode === "write" ? { method: "PUT", headers: { "Content-Type": "text/plain" }, body: "x" } : {});
        await res.arrayBuffer();
        return res.ok ? [f] : [];
      }));
      return read.flat();
    }
    const look = (folder: string, before: Parameters<typeof stillOpen>[0][0]["before"], saved = before) =>
      stillOpen([{ url: folder, before, saved }], [], owner.webId, owner.pod, () => true);
    /** The files the app says `who` can still read, or change: named, or in a named folder without nearer rules. */
    function said(folder: string, found: NonNullable<Awaited<ReturnType<typeof stillOpen>>>, who: string, mode: "read" | "write" = "read"): string[] {
      const as = who === "public" ? ["public"] : who === "authenticated" ? ["public", "authenticated"] : ["public", "authenticated", who];
      const isIn = (url: string) => found.open.some((o) => o.url === url && o.who.some((w) => as.includes(w.who) && w.modes.includes(mode)));
      const ownRules = ["anyone.md", "agent.md", files[3], "group.md", "signed.md", "w-anyone.md", "w-person.md", "both.md", "sub/closed.md", "sub/deep/person.md"];
      return files.filter((f) => isIn(folder + f) || (!ownRules.includes(f) && f.includes("/") && isIn(folder + f.slice(0, f.indexOf("/") + 1))));
    }

    it("public and a person taken off: what is named is what each reader still opens", async () => {
      const folder = await make([PUBLIC, "Read"], [named(agent), "Read"], [named(person), "Read"]);
      const draft = await loadDraft(folder, owner.webId, owner.pod);
      draft.visibility = "me";
      await saveDraft(draft, owner.webId, owner.pod);
      const found = (await look(folder, draft.access, savedRules(draft)))!;
      for (const who of Object.keys(readers)) {
        for (const mode of ["read", "write"] as const) expect([who, mode, said(folder, found, who, mode)]).toEqual([who, mode, await really(folder, who, mode)]);
      }
      expect(found.check.map((c) => c.path)).toEqual(["group.md"]);
      expect(found.complete).toBe(false); // group.md's rules are not understood
      expect(found.open.map((o) => o.path)).toContain("odd name é&.md");
      expect(found.open.map((o) => o.path)).not.toContain("list/");
    });

    it("a share stopped: only what the agent still opens", async () => {
      const folder = await make([named(agent), "Read"], [named(person), "Read"]);
      const plan = await stopPlan(folder, owner.webId, owner.pod, agent, []);
      await stopSharingAs(plan, owner.webId, "keep");
      const found = (await look(folder, { ...plan.now, inherits: plan.inside }))!;
      expect(said(folder, found, agent)).toEqual(await really(folder, agent));
      expect(found.open.some((o) => o.who.some((w) => w.who === person))).toBe(false);
    });

    it("the pod itself, closed: files inside with public rules are named", async () => {
      const folder = await make([PUBLIC, "Read"]);
      await rules(owner.pod, [PUBLIC, "Read", "here"]);
      const draft = await loadDraft(owner.pod, owner.webId, owner.pod);
      draft.visibility = "me";
      await saveDraft(draft, owner.webId, owner.pod);
      const found = (await look(owner.pod, draft.access, savedRules(draft)))!;
      const paths = found.open.map((o) => o.path);
      const name = folder.slice(owner.pod.length);
      expect(paths).toEqual(expect.arrayContaining([name, name + "anyone.md", name + "sub/"]));
      expect(paths).not.toContain(name + "list/");
    });
  });
}
