import { describe, it, expect } from "vitest";
import { appLink, captureRoute, collectiveFromInput, linkFace, openFromInput, readFindInput, takeRoute } from "./invite";

describe("a collective link opened before sign-in", () => {
  const hash = `#/c/${encodeURIComponent("https://pod.example/hs/config.ttl")}/new`;
  it("is kept for the round trip and taken once", () => {
    sessionStorage.clear();
    window.history.replaceState(null, "", `/${hash}`);
    captureRoute();
    window.history.replaceState(null, "", "/"); // the redirect strips the fragment
    captureRoute(); // and a load without a route leaves the saved one alone
    expect(takeRoute()).toEqual({ name: "news", address: "https://pod.example/hs/config.ttl" });
    expect(takeRoute()).toBeNull();
  });
  it("keeps nothing for other routes", () => {
    sessionStorage.clear();
    for (const h of ["#/", "#/you", "#/p/private/", "#/f/https%3A%2F%2Fx.example%2F"]) {
      window.history.replaceState(null, "", `/${h}`);
      captureRoute();
    }
    expect(takeRoute()).toBeNull();
  });
});

describe("what someone pastes to join a collective", () => {
  const address = "https://pod.example/hs/config.ttl";

  it("takes the address out of an invitation link, whichever backoffice served it", () => {
    expect(collectiveFromInput(` https://backoffice.example/?collective=${encodeURIComponent(address)} `)).toBe(address);
  });

  it("takes the collective's address as it is", () => {
    expect(collectiveFromInput(address)).toBe(address);
    expect(collectiveFromInput("not a url")).toBe("not a url");
  });
});

describe("a link to another backoffice", () => {
  it("uses the given base instead of this app, dropping its path, query and hash", () => {
    const link = appLink("collective", "https://pod.syntonie.be/collective/collective.ttl", "https://backoffice.syntonie.be/x?y=1#z");
    expect(link).toBe("https://backoffice.syntonie.be/x?collective=https://pod.syntonie.be/collective/collective.ttl");
  });
  it("falls back to this app without a base", () => {
    expect(appLink("collective", "https://a.example/c", null)).toBe(appLink("collective", "https://a.example/c"));
  });
});

describe("a link that opens something shared, signed in", () => {
  const address = "https://pod.example/xavier/shared/a b&c.md";

  it("carries the address readably, and gives it back whole", () => {
    const link = appLink("open", address);
    expect(link).toContain("?open=https://pod.example/xavier/shared/");
    expect(new URL(link).searchParams.get("open")).toBe(address);
    expect(openFromInput(` ${link} `)).toBe(address);
    expect(openFromInput("https://pod.example/xavier/")).toBe("https://pod.example/xavier/");
  });

  it("shows the app's host and the address's tail", () => {
    expect(linkFace(appLink("open", "https://pod.example/xavier/shared/notes.md"), "open")).toMatch(/\/\?open=…\/shared\/notes\.md$/);
  });
});

describe("what someone types to join", () => {
  const MAP = "https://map.example/";
  const address = "https://vulca.pod.example/collective.ttl";
  const read = (text: string) => readFindInput(text, MAP);

  it("takes an invitation link or an address as the address, never as a question", () => {
    expect(read(` https://backoffice.example/?collective=${address} `)).toEqual({ kind: "address", address });
    expect(read(address)).toEqual({ kind: "address", address });
    // Mistyped: still not something to send to the directory.
    expect(read(`ttps://backoffice.example/?collective=${address}`).kind).toBe("address");
    expect(read("https://not a url").kind).toBe("address");
  });

  it("reads a host with a path as an address missing its https://", () => {
    expect(read("vulca.pod.example/collective.ttl")).toEqual({ kind: "address", address });
    expect(read(`backoffice.example/?collective=${address}`)).toEqual({ kind: "address", address });
    expect(read("map.example/?space=network_vulca")).toEqual({ kind: "id", id: "network_vulca" });
  });

  it("reads a place on the directory's own map, and no other site's", () => {
    expect(read("https://map.example/?space=network_vulca")).toEqual({ kind: "id", id: "network_vulca" });
    expect(read("https://evil.example/?space=network_vulca").kind).toBe("address");
    expect(read("https://map.example/").kind).toBe("address");
  });

  it("takes anything else as a name", () => {
    for (const name of ["vulca", "Make.it", "Fab Lab / Brussels", "Maker: lab", "St. Mary's"]) {
      expect(read(` ${name} `)).toEqual({ kind: "name", query: name });
    }
  });

  it("knows only addresses without a directory", () => {
    expect(readFindInput("vulca", null)).toEqual({ kind: "address", address: "vulca" });
    expect(readFindInput("https://map.example/?space=network_vulca", null)).toEqual({
      kind: "address",
      address: "https://map.example/?space=network_vulca",
    });
  });
});
