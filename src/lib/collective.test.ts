import { describe, it, expect, vi } from "vitest";
import { Parser } from "n3";

vi.mock("./auth", () => ({ authFetch: vi.fn() }));

const {
  parseCollectiveConfig,
  parseProfile,
  parseRoster,
  membershipState,
  profileDocOf,
  buildJoin,
  buildAnnounce,
  NS,
  forwardingTarget,
  isNamedBy,
  declaresMembership,
  collectivePath,
} = await import("./collective");

const CONFIG_URL = "https://pod.example/hyperscope/config.ttl";
/** A config in the old namespace, as HyperScope's still is: read exactly as before §7. */
const CONFIG = `
@prefix hs:   <${NS.hsLegacy}> .
@prefix foaf: <http://xmlns.com/foaf/0.1/> .
@prefix ldp:  <http://www.w3.org/ns/ldp#> .
<#hyperscope> a hs:Collective ;
  foaf:name "HyperScope" ;
  hs:roster <membres.ttl> ;
  ldp:inbox <inbox/> ;
  hs:agent <agents/agent#me> ;
  hs:bundleFolder "output2/hyperscope/" .
`;

describe("parseCollectiveConfig", () => {
  it("resolves every IRI against the config's own location; the collective IS the group", () => {
    expect(parseCollectiveConfig(CONFIG, CONFIG_URL)).toEqual({
      configUrl: CONFIG_URL,
      layout: "root" as const,
      group: "https://pod.example/hyperscope/config.ttl#hyperscope",
      name: "HyperScope",
      roster: "https://pod.example/hyperscope/membres.ttl",
      inbox: "https://pod.example/hyperscope/inbox/",
      agent: "https://pod.example/hyperscope/agents/agent#me",
      suggestedFolder: "output2/hyperscope/",
      sharing: true,
    });
  });

  it("picks the collective a memberOf link names, when a document declares several", () => {
    const two = CONFIG + `<#other> a hs:Collective ; foaf:name "Other" ; hs:roster <o.ttl> ;
      ldp:inbox <o/> ; hs:agent <o#me> ; hs:bundleFolder "o/" .`;
    expect(parseCollectiveConfig(two, CONFIG_URL, CONFIG_URL + "#other").name).toBe("Other");
    expect(() => parseCollectiveConfig(two, CONFIG_URL)).toThrow(/several/);
  });

  it("reads an optional slogan and description, and ignores one written twice", () => {
    const withCopy = CONFIG.replace('foaf:name "HyperScope" ;', `foaf:name "HyperScope" ;
      <http://schema.org/slogan> "Look closer, together." ;
      <http://schema.org/description> "A collective of people who read slowly." ;`);
    expect(parseCollectiveConfig(withCopy, CONFIG_URL)).toMatchObject({
      slogan: "Look closer, together.",
      description: "A collective of people who read slowly.",
    });
    const twice = withCopy.replace('"Look closer, together." ;', '"Look closer, together.", "Another." ;');
    const parsed = parseCollectiveConfig(twice, CONFIG_URL);
    expect(parsed.slogan).toBeUndefined();
    expect(parsed.description).toBe("A collective of people who read slowly.");
    expect(parseCollectiveConfig(CONFIG, CONFIG_URL)).not.toHaveProperty("slogan");
  });

  it("names the missing prefix line when the file uses one it does not declare", () => {
    const noPrefix = CONFIG.replace('foaf:name "HyperScope" ;', 'foaf:name "HyperScope" ; schema:slogan "Hi." ;');
    expect(() => parseCollectiveConfig(noPrefix, CONFIG_URL)).toThrow("@prefix schema: <http://schema.org/> .");
  });

  it("refuses a config with no agent rather than guessing one", () => {
    const noAgent = CONFIG.replace("hs:agent <agents/agent#me> ;", "");
    expect(() => parseCollectiveConfig(noAgent, CONFIG_URL)).toThrow(/expected exactly one hs:agent, found 0/);
  });

  it("still requires the folder in the old namespace", () => {
    const noFolder = CONFIG.replace(';\n  hs:bundleFolder "output2/hyperscope/" .', " .");
    expect(() => parseCollectiveConfig(noFolder, CONFIG_URL)).toThrow(/expected exactly one hs:bundleFolder, found 0/);
  });

  it("accepts a folder path inside the member's pod, and nothing that climbs out of it", () => {
    const at = (folder: string) => CONFIG.replace('"output2/hyperscope/"', `"${folder}"`);
    expect(parseCollectiveConfig(at("output2/hyperscope/"), CONFIG_URL).suggestedFolder).toBe("output2/hyperscope/");
    for (const bad of ["../private/", "output2/../settings/", "/output2/", "output2/hyperscope", "./x/", "a//b/"]) {
      expect(() => parseCollectiveConfig(at(bad), CONFIG_URL), bad).toThrow(/hs:bundleFolder must be a folder path/);
      expect(() => parseCollectiveConfig(sc(`sc:feature sc:Sharing ; sc:agent <agent#me> ; sc:suggestedFolder "${bad}"`), CONFIG_URL), bad)
        .toThrow(/sc:suggestedFolder must be a folder path/);
    }
  });

  it("refuses a document that declares no collective", () => {
    expect(() => parseCollectiveConfig("<#x> <#y> <#z> .", CONFIG_URL)).toThrow(/no sc:Collective/);
  });
});

/** A config in the new namespace (solid-kit ADR 006 §7, amended 2026-11-17), with `extra` terms. */
function sc(extra: string): string {
  return `
@prefix sc:   <${NS.sc}> .
@prefix hs:   <${NS.hsLegacy}> .
@prefix foaf: <http://xmlns.com/foaf/0.1/> .
@prefix ldp:  <http://www.w3.org/ns/ldp#> .
<#openfab> a sc:Collective ;
  foaf:name "OpenFab" ;
  sc:roster <membres.ttl> ;
  ldp:inbox <inbox/> ${extra ? `; ${extra}` : ""} .
`;
}

describe("parseCollectiveConfig, new namespace (sc:)", () => {
  const base = {
    configUrl: CONFIG_URL,
    layout: "root" as const,
    group: CONFIG_URL + "#openfab",
    name: "OpenFab",
    roster: "https://pod.example/hyperscope/membres.ttl",
    inbox: "https://pod.example/hyperscope/inbox/",
  };

  it("without sc:Sharing is membership only: no agent, no folder needed", () => {
    expect(parseCollectiveConfig(sc(""), CONFIG_URL)).toEqual({ ...base, sharing: false });
  });

  it("without sc:Sharing keeps an agent or a folder it names, and shares nothing", () => {
    expect(parseCollectiveConfig(sc('sc:agent <agent#me> ; sc:suggestedFolder "shared/openfab/"'), CONFIG_URL)).toEqual({
      ...base,
      sharing: false,
      agent: "https://pod.example/hyperscope/agent#me",
      suggestedFolder: "shared/openfab/",
    });
    expect(() => parseCollectiveConfig(sc("sc:agent <a#me>, <b#me>"), CONFIG_URL)).toThrow(/at most one sc:agent, found 2/);
  });

  it("with sc:Sharing shares with its one agent; the folder stays a suggestion, optional", () => {
    expect(parseCollectiveConfig(sc('sc:feature sc:Sharing ; sc:agent <agent#me> ; sc:suggestedFolder "shared/openfab/"'), CONFIG_URL)).toEqual({
      ...base,
      sharing: true,
      agent: "https://pod.example/hyperscope/agent#me",
      suggestedFolder: "shared/openfab/",
    });
    expect(parseCollectiveConfig(sc("sc:feature sc:Sharing ; sc:agent <agent#me>"), CONFIG_URL)).toEqual({
      ...base,
      sharing: true,
      agent: "https://pod.example/hyperscope/agent#me",
    });
  });

  it("refuses sc:Sharing without exactly one agent rather than guessing one", () => {
    expect(() => parseCollectiveConfig(sc("sc:feature sc:Sharing"), CONFIG_URL)).toThrow(
      /sc:feature sc:Sharing needs an agent: expected exactly one sc:agent, found 0/
    );
    expect(() => parseCollectiveConfig(sc("sc:feature sc:Sharing ; sc:agent <a#me>, <b#me>"), CONFIG_URL)).toThrow(/found 2/);
  });

  it("ignores a feature it does not know", () => {
    expect(parseCollectiveConfig(sc("sc:feature sc:Graph"), CONFIG_URL).sharing).toBe(false);
  });

  it("refuses a term given in both namespaces, naming both", () => {
    const both = sc("sc:feature sc:Sharing ; sc:agent <a#me> ; hs:agent <b#me>");
    expect(() => parseCollectiveConfig(both, CONFIG_URL)).toThrow(/gives both sc:agent and hs:agent: keep sc:agent only/);
    expect(() => parseCollectiveConfig(sc("hs:roster <old.ttl>"), CONFIG_URL)).toThrow(/sc:roster and hs:roster/);
    expect(() => parseCollectiveConfig(sc('sc:suggestedFolder "a/" ; hs:bundleFolder "b/"'), CONFIG_URL)).toThrow(
      /sc:suggestedFolder and hs:bundleFolder/
    );
    // The old file, half migrated: the same refusal.
    const half = CONFIG.replace("hs:agent <agents/agent#me> ;", `hs:agent <agents/agent#me> ; <${NS.sc}agent> <other#me> ;`);
    expect(() => parseCollectiveConfig(half, CONFIG_URL)).toThrow(/sc:agent and hs:agent/);
  });

  it("reads a term left in the old namespace when the new one does not give it", () => {
    expect(parseCollectiveConfig(sc('sc:feature sc:Sharing ; hs:agent <agent#me> ; hs:bundleFolder "o/"'), CONFIG_URL)).toMatchObject({
      sharing: true,
      agent: "https://pod.example/hyperscope/agent#me",
      suggestedFolder: "o/",
    });
  });

  it("finds a collective typed in either namespace among several", () => {
    const two = CONFIG + `<#openfab> a sc:Collective ; foaf:name "OpenFab" ; sc:roster <o.ttl> ; ldp:inbox <o/> .`;
    const withPrefix = `@prefix sc: <${NS.sc}> .\n` + two;
    expect(parseCollectiveConfig(withPrefix, CONFIG_URL, CONFIG_URL + "#openfab")).toMatchObject({ name: "OpenFab", sharing: false });
    expect(parseCollectiveConfig(withPrefix, CONFIG_URL, CONFIG_URL + "#hyperscope")).toMatchObject({ name: "HyperScope", sharing: true });
    expect(() => parseCollectiveConfig(withPrefix, CONFIG_URL)).toThrow(/several/);
  });

  it("names the sc: prefix line when it is missing", () => {
    const noPrefix = sc("").replace(/@prefix sc:.*\n/, "");
    expect(() => parseCollectiveConfig(noPrefix, CONFIG_URL)).toThrow(`@prefix sc: <${NS.sc}> .`);
  });
});

describe("parseProfile and parseRoster", () => {
  const WEBID = "https://pod.example/alice/profile/card#me";
  const GROUP = "https://pod.example/hyperscope/membres.ttl#hyperscope";

  it("reads the member-side declarations", () => {
    const turtle = `
      @prefix foaf: <http://xmlns.com/foaf/0.1/> . @prefix org: <http://www.w3.org/ns/org#> .
      @prefix acl: <http://www.w3.org/ns/auth/acl#> . @prefix ldp: <http://www.w3.org/ns/ldp#> .
      <#me> foaf:name "Alice" ; org:memberOf <${GROUP}> ;
        acl:delegates <https://pod.example/alice_agent/profile/card#me> ; ldp:inbox </alice/inbox/> .`;
    expect(parseProfile(turtle, profileDocOf(WEBID), WEBID)).toEqual({
      name: "Alice",
      memberOf: [GROUP],
      delegates: ["https://pod.example/alice_agent/profile/card#me"],
      inbox: "https://pod.example/alice/inbox/",
    });
  });

  it("reads the roster, whose subject is the collective's IRI in config.ttl", () => {
    const turtle = `
      @prefix foaf: <http://xmlns.com/foaf/0.1/> .
      <config.ttl#hyperscope> foaf:member <${WEBID}> .`;
    expect(
      parseRoster(turtle, "https://pod.example/hyperscope/membres.ttl", "https://pod.example/hyperscope/config.ttl#hyperscope")
    ).toEqual([WEBID]);
  });

  it("finds the profile document by dropping the fragment, not by guessing a layout", () => {
    expect(profileDocOf(WEBID)).toBe("https://pod.example/alice/profile/card");
  });
});

describe("membershipState — the ADR 006 table", () => {
  it.each([
    [true, true, "member"],
    [true, false, "pending"],
    [false, true, "left"],
    [false, false, "none"],
  ] as const)("declares=%s listed=%s → %s", (declares, listed, state) => {
    expect(membershipState(declares, listed)).toBe(state);
  });

  it("an unreadable roster is not a refusal: a pending applicant cannot read it", () => {
    expect(membershipState(true, null)).toBe("pending");
    expect(membershipState(false, null)).toBe("unknown");
  });
});

describe("activities", () => {
  const ACTOR = "https://pod.example/alice/profile/card#me";
  const GROUP = "https://pod.example/hyperscope/membres.ttl#hyperscope";
  const AT = new Date("2026-09-24T12:00:00Z");
  const base = "https://pod.example/hyperscope/inbox/abc";

  function triples(turtle: string) {
    return new Parser({ baseIRI: base })
      .parse(turtle)
      .map((q) => [q.predicate.value.split(/[#/]/).pop(), q.object.value]);
  }

  it("builds a Join about the created resource itself", () => {
    const t = triples(buildJoin(ACTOR, GROUP, "Alice", AT));
    expect(t).toContainEqual(["type", NS.as + "Join"]);
    expect(t).toContainEqual(["actor", ACTOR]);
    expect(t).toContainEqual(["object", GROUP]);
    expect(t).toContainEqual(["published", "2026-09-24T12:00:00.000Z"]);
  });

  it("escapes a name with quotes instead of breaking the Turtle", () => {
    const t = triples(buildJoin(ACTOR, GROUP, 'Al "the" ice', AT));
    expect(t).toContainEqual(["summary", 'Al "the" ice asks to join.']);
  });

  it("builds an Announce naming the bundle and the collective", () => {
    const bundle = "https://pod.example/alice/output2/hyperscope/";
    const t = triples(buildAnnounce(ACTOR, bundle, GROUP, AT));
    expect(t).toContainEqual(["type", NS.as + "Announce"]);
    expect(t).toContainEqual(["object", bundle]);
    expect(t).toContainEqual(["target", GROUP]);
  });
});

describe("docs/examples — the files to upload", () => {
  it("membres.ttl lists members under the group IRI that config.ttl declares", async () => {
    const { readFileSync } = await import("node:fs");
    const { resolve } = await import("node:path");
    const turtle = readFileSync(resolve(process.cwd(), "docs/examples/hyperscope-membres.ttl"), "utf8");
    expect(
      parseRoster(turtle, "https://pod.nicolasdb.eu/hyperscope/membres.ttl", "https://pod.nicolasdb.eu/hyperscope/config.ttl#hyperscope")
    ).toEqual(["https://pod.nicolasdb.eu/hyperscope_ndb/profile/card#me"]);
  });

  it("is the file to upload, so it must parse to the live HyperScope values", async () => {
    const { readFileSync } = await import("node:fs");
    const { resolve } = await import("node:path");
    const turtle = readFileSync(resolve(process.cwd(), "docs/examples/hyperscope-config.ttl"), "utf8");
    const url = "https://pod.nicolasdb.eu/hyperscope/config.ttl";
    expect(parseCollectiveConfig(turtle, url)).toEqual({
      configUrl: url,
      layout: "root" as const,
      group: "https://pod.nicolasdb.eu/hyperscope/config.ttl#hyperscope",
      name: "HyperScope",
      roster: "https://pod.nicolasdb.eu/hyperscope/membres.ttl",
      inbox: "https://pod.nicolasdb.eu/hyperscope/inbox/",
      agent: "https://pod.nicolasdb.eu/hyperscope/agents/agent#me",
      suggestedFolder: "output2/hyperscope/",
      sharing: true,
    });
  });

  it("the template a collective starts from parses, placeholders and all: membership only", async () => {
    const { readFileSync } = await import("node:fs");
    const { resolve } = await import("node:path");
    const turtle = readFileSync(resolve(process.cwd(), "templates/collective/config.ttl"), "utf8");
    const url = "https://pod.example/collective/config.ttl";
    const membership = {
      configUrl: url,
      layout: "root" as const,
      group: "https://pod.example/collective/config.ttl#NOM",
      name: "NOM-DU-COLLECTIF",
      roster: "https://pod.example/collective/membres.ttl",
      inbox: "https://pod.example/collective/inbox/",
    };
    expect(parseCollectiveConfig(turtle, url)).toEqual({ ...membership, sharing: false });
    // The pipeline half: its three lines uncommented.
    const sharing = turtle.replace(/^(\s*)# (sc:(feature|agent|suggestedFolder) )/gm, "$1$2");
    expect(parseCollectiveConfig(sharing, url)).toEqual({
      ...membership,
      sharing: true,
      agent: "https://pod.example/collective/profile/AGENT#me",
      suggestedFolder: "output2/NOM/",
    });
  });

  it("the roster template holds no member yet", async () => {
    const { readFileSync } = await import("node:fs");
    const { resolve } = await import("node:path");
    const turtle = readFileSync(resolve(process.cwd(), "templates/collective/membres.ttl"), "utf8");
    expect(
      parseRoster(turtle, "https://pod.example/collective/membres.ttl", "https://pod.example/collective/config.ttl#NOM")
    ).toEqual([]);
  });
});

describe("the collective.ttl layout (solid-kit ADR 006 §10)", () => {
  const ROOT = "https://mom-team.pod.example/";
  const ENTRY = ROOT + "collective.ttl";
  const SC_CONFIG = `
@prefix sc:   <${NS.sc}> .
@prefix foaf: <http://xmlns.com/foaf/0.1/> .
@prefix ldp:  <http://www.w3.org/ns/ldp#> .
<#mom-team> a sc:Collective ; foaf:name "mom-team" ; sc:roster <collective/members.ttl> ; ldp:inbox <inbox/> ;
  sc:feature sc:Sharing ; sc:agent <profile/intra-agent#me> .
`;
  const NOTE = `<#mom-team> <http://www.w3.org/2002/07/owl#sameAs> <collective.ttl#mom-team> .`;

  it("an entry file named collective.ttl keeps its folders under collective/", () => {
    const c = parseCollectiveConfig(SC_CONFIG, ENTRY);
    expect(c.layout).toBe("collective");
    expect(c.roster).toBe(ROOT + "collective/members.ttl");
    expect(collectivePath(c, "snapshots/")).toBe(ROOT + "collective/snapshots/");
  });

  it("a config.ttl keeps the layout before: folders at the root", () => {
    const c = parseCollectiveConfig(CONFIG, CONFIG_URL);
    expect(c.layout).toBe("root");
    expect(collectivePath(c, "depots/")).toBe("https://pod.example/hyperscope/depots/");
  });

  it("a forwarding note points at the new IRI", () => {
    expect(forwardingTarget(NOTE, ROOT + "config.ttl")).toBe(ENTRY + "#mom-team");
    expect(forwardingTarget(NOTE, ROOT + "config.ttl", ROOT + "config.ttl#mom-team")).toBe(ENTRY + "#mom-team");
    expect(forwardingTarget(NOTE, ROOT + "config.ttl", ROOT + "config.ttl#other")).toBeNull();
  });

  it("a document that still declares a collective is never a forwarding note", () => {
    expect(forwardingTarget(SC_CONFIG + NOTE, ROOT + "config.ttl")).toBeNull();
  });

  it("a member not moved yet is still a member: the old IRI names the collective", () => {
    const moved = { ...parseCollectiveConfig(SC_CONFIG, ENTRY), movedFrom: ROOT + "config.ttl#mom-team" };
    expect(declaresMembership({ memberOf: [ROOT + "config.ttl#mom-team"] }, moved)).toBe(true);
    expect(declaresMembership({ memberOf: [ENTRY + "#mom-team"] }, moved)).toBe(true);
    expect(declaresMembership({ memberOf: [ROOT + "config.ttl#other"] }, moved)).toBe(false);
    expect(isNamedBy(moved, ROOT + "config.ttl#mom-team")).toBe(true);
    expect(isNamedBy(moved, ENTRY)).toBe(true);
  });
});
