import { describe, it, expect } from "vitest";
import { podLabel, podSource, trimAddress, webIdName } from "./address";

const POD = "https://pod.example/amina/";

describe("podSource", () => {
  it("names the pod an address is on: its subdomain, or its first folder on a shared host", () => {
    expect(podSource("https://openfab.pod.syntonie.be/collective/", POD)).toBe("openfab");
    expect(podSource("https://mom-team.pod.mapsofmaking.org/collective/", POD)).toBe("mom-team");
    expect(podSource("https://pod.nicolasdb.eu/hyperscope_ndb/shared/", POD)).toBe("hyperscope_ndb");
    expect(podSource("https://pod.example/xavier%20b/shared/", POD)).toBe("xavier b");
    expect(podSource("https://neil.example/", POD)).toBe("neil.example");
  });

  it("says when it is your own pod, and keeps anything that is not an address", () => {
    expect(podSource(POD + "shared/", POD)).toBe("your pod");
    expect(podSource("not an address", POD)).toBe("not an address");
  });
});

describe("trimAddress", () => {
  it("drops your provider's host, keeping the useful end", () => {
    expect(trimAddress("https://pod.example/neil/profile/card#me", POD)).toBe("…/neil/profile/card#me");
    expect(trimAddress(POD + "projects/readme.md", POD)).toBe("…/amina/projects/readme.md");
  });

  it("keeps another host, and anything that is not an address", () => {
    expect(trimAddress("https://other.example/x/shared/", POD)).toBe("other.example/x/shared/");
    expect(trimAddress("not an address", POD)).toBe("not an address");
  });

  it("names your pod by its last part, or its host when it is the whole domain", () => {
    expect(podLabel(POD)).toBe("…/amina/");
    expect(podLabel("https://neil.example/")).toBe("neil.example/");
  });

  it("names a person by their pod's folder, or the host's first part", () => {
    expect(webIdName("https://pod.example/nicolas_claude/profile/card#me")).toBe("nicolas_claude");
    expect(webIdName("https://neil.example/profile/card#me")).toBe("neil");
    expect(webIdName("https://pod.example/nicolas/profile/claude#me")).toBe("claude");
    expect(webIdName("https://pod.example/nicolas/profile/claude-2#me")).toBe("claude-2");
    expect(webIdName("https://id.example/people/sam.ttl#me")).toBe("sam");
    expect(webIdName("not an address")).toBe("not an address");
  });
});
