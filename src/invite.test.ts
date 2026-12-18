import { describe, it, expect } from "vitest";
import { appLink, captureRoute, collectiveFromInput, linkFace, openFromInput, takeRoute } from "./invite";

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
