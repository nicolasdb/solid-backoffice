import { beforeEach, describe, it, expect } from "vitest";
import { appLink, captureInvite, collectiveFromInput, linkFace, openFromInput, pendingInvite, pendingOpen, pendingSetup, podRoot, samePod, setSetup } from "./invite";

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

describe("a set-up link", () => {
  const POD = "https://zz-net.pod.example/";
  const open = (query: string) => {
    window.history.replaceState(null, "", `/${query}`);
    captureInvite();
  };
  beforeEach(() => {
    sessionStorage.clear();
    window.history.replaceState(null, "", "/");
  });

  it("is kept for after sign-in and taken out of the address, so a reload does not replay it", () => {
    open(`?setup=${POD}&title=ZZ%20Net%20%26%20co&description=Two%0Alines#/c`);
    expect(pendingSetup()).toEqual({ pod: POD, title: "ZZ Net & co", description: "Two\nlines" });
    expect(window.location.search + window.location.hash).toBe("#/c");
    setSetup(null);
    captureInvite();
    expect(pendingSetup()).toBeNull();
  });

  it("works without a title or a description", () => {
    open(`?setup=${encodeURIComponent(POD)}`);
    expect(pendingSetup()).toEqual({ pod: POD, title: "", description: "" });
  });

  it("leaves an invitation, an open link and their address as they were", () => {
    open(`?collective=https://a.example/c.ttl&open=https://a.example/x&setup=${POD}&title=T`);
    expect(pendingInvite()).toBe("https://a.example/c.ttl");
    expect(pendingOpen()).toBe("https://a.example/x");
    expect(pendingSetup()?.pod).toBe(POD);
    const left = new URL(window.location.href).searchParams;
    expect([...left.keys()]).toEqual(["collective", "open"]);
    expect(left.get("collective")).toBe("https://a.example/c.ttl");
  });

  it("touches nothing in an address without ?setup=", () => {
    open("?collective=https://a.example/c.ttl&title=kept");
    expect(window.location.search).toBe("?collective=https://a.example/c.ttl&title=kept");
    expect(pendingSetup()).toBeNull();
  });

  it("refuses what is not a web address, and http except on this computer", () => {
    for (const bad of ["javascript:alert(1)", "data:text/html,x", "zz-net.pod.example", "", "http://pod.example/", "http://localhost.evil.example/"]) {
      open(`?setup=${encodeURIComponent(bad)}&title=T`);
      expect(pendingSetup(), bad).toBeNull();
      expect(window.location.search).toBe("");
    }
    open("?setup=http://localhost:3000/zz/");
    expect(pendingSetup()?.pod).toBe("http://localhost:3000/zz/");
  });

  it("cuts the title at 200 characters and the description at 2000, never inside an emoji", () => {
    open(`?setup=${POD}&title=${"a".repeat(199)}${encodeURIComponent("🌊🌊")}&description=${"b".repeat(2500)}`);
    expect(pendingSetup()!.title).toBe("a".repeat(199) + "🌊");
    expect(pendingSetup()!.description).toBe("b".repeat(2000));
  });

  it("ignores a kept value it cannot read", () => {
    sessionStorage.setItem("solid-backoffice.setup", '{"pod":3}');
    expect(pendingSetup()).toBeNull();
    sessionStorage.setItem("solid-backoffice.setup", "{");
    expect(pendingSetup()).toBeNull();
  });

  it("compares pod roots whatever the host's case, the port or the last slash, and nothing looser", () => {
    expect(samePod("https://ZZ-Net.Pod.Example", POD)).toBe(true);
    expect(samePod("https://zz-net.pod.example:443/?x=1#me", POD)).toBe(true);
    expect(samePod("https://pod.example/zz", "https://pod.example/zz/")).toBe(true);
    expect(samePod("https://pod.example/ZZ/", "https://pod.example/zz/")).toBe(false);
    expect(samePod("https://pod.example/zz/profile/card#me", "https://pod.example/zz/")).toBe(false);
    expect(samePod("https://pod.example/zz-net/", "https://pod.example/zz/")).toBe(false);
    expect(samePod("nope", "nope")).toBe(false);
    expect(podRoot("https://zz-net.pod.example@evil.example/")).toBe("https://evil.example/");
  });
});
