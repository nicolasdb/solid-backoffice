import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderShell, tabsFor, bindShell } from "./shell";
import { listIdentities, rememberIdentity } from "./lib/identities";

const WEBID = "https://pod.example/neil/profile/card#me";

function shell(todo = 0): HTMLElement {
  const box = document.createElement("div");
  box.innerHTML = renderShell({ webId: WEBID, name: "Neil", tabs: tabsFor({ name: "places", path: "" }), todo, body: "" });
  return box;
}

describe("the tabs", () => {
  it("has Pods first, then Collectives, whatever the number of collectives", () => {
    const tabs = tabsFor({ name: "places", path: "" });
    expect(tabs.map((t) => t.label)).toEqual(["Pods", "Collectives"]);
    expect(tabs[0]).toMatchObject({ href: "#/p/", current: true });
    expect(tabs[1]).toMatchObject({ href: "#/c", current: false });
  });

  it("marks Pods on your pod and on what you follow", () => {
    for (const route of [{ name: "places", path: "a/" }, { name: "following" }, { name: "followed", address: "https://x.example/" }] as const) {
      expect(tabsFor(route).filter((t) => t.current).map((t) => t.label)).toEqual(["Pods"]);
    }
  });

  it("marks Collectives on the list and on one collective, with the requests waiting", () => {
    for (const route of [{ name: "collectives" }, { name: "collective", address: "https://pod.example/hs/config.ttl" }] as const) {
      expect(tabsFor(route).filter((t) => t.current).map((t) => t.label)).toEqual(["Collectives"]);
    }
    expect(tabsFor({ name: "collectives" }, 2)[1].badge).toBe(2);
    expect(tabsFor({ name: "collectives" }, 0)[1].badge).toBeUndefined();
  });

  it("marks no tab on You", () => {
    expect(tabsFor({ name: "you" }).some((t) => t.current)).toBe(false);
  });
});

describe("you, under the avatar", () => {
  it("holds your name, your WebID to copy, the way to You, and Sign out", () => {
    const box = shell();
    const pop = box.querySelector(".account-pop")!;
    expect(pop.textContent).toContain("Neil");
    expect(pop.querySelector<HTMLElement>("[data-copy]")!.dataset.copy).toBe(WEBID);
    expect(pop.querySelector('a[href="#/you"]')!.textContent).toContain("Your name, agent and inbox");
    expect(pop.querySelector("#logout")).not.toBeNull();
    expect(box.querySelector(".avatar-dot")).toBeNull();
  });

  it("puts a dot on the avatar while a step of You is left to do", () => {
    const box = shell(1);
    expect(box.querySelector(".avatar-dot")).not.toBeNull();
    expect(box.querySelector(".account-pop")!.textContent).toContain("1 to do");
    expect(box.querySelector("summary")!.getAttribute("aria-label")).toContain("1 to do");
  });
});

describe("Other WebIDs, listed in the account menu", () => {
  const OTHER = "https://other.example/sam/profile/card#me";
  beforeEach(() => localStorage.clear());

  function mounted(onSwitch = vi.fn()) {
    rememberIdentity({ webId: OTHER, issuer: "https://other.example/", name: "Sam" });
    rememberIdentity({ webId: WEBID, issuer: "https://pod.example/", name: "Neil" });
    const box = shell();
    document.body.append(box);
    bindShell(box, vi.fn(), onSwitch);
    return { box, onSwitch };
  }

  it("lists the others directly between You and Sign out, not the current one, with no toggle", () => {
    const { box } = mounted();
    const links = [...box.querySelectorAll(".account-pop .menu-link")].map((l) => l.id || l.getAttribute("href") || l.getAttribute("data-switch"));
    expect(box.querySelector("#switch-open")).toBeNull();
    expect(links.indexOf(OTHER)).toBeGreaterThan(links.indexOf("#/you"));
    expect(links.indexOf(OTHER)).toBeLessThan(links.indexOf("switch-another"));
    expect(links.indexOf("switch-provider")).toBeLessThan(links.indexOf("logout"));
    const list = box.querySelector<HTMLElement>("#switch-list")!;
    expect(list.hidden).toBe(false);
    expect(list.textContent).toContain("Sam");
    expect(list.textContent).not.toContain("Neil");
    expect(box.querySelector("#switch-forget-all")).not.toBeNull();
  });

  it("renders nothing empty when there is no other identity", () => {
    rememberIdentity({ webId: WEBID, issuer: "https://pod.example/", name: "Neil" });
    const box = shell();
    expect(box.querySelector("#switch-list")).toBeNull();
    expect(box.querySelector("#switch-others")).toBeNull();
    expect(box.querySelector("#switch-forget-all")).toBeNull();
    expect(box.querySelector("#switch-another")).not.toBeNull();
    for (const el of box.querySelectorAll(".account-pop .account-sec")) expect(el.children.length).toBeGreaterThan(0);
  });

  it("hands the chosen identity over, and the two other ways", () => {
    const { box, onSwitch } = mounted();
    box.querySelector<HTMLButtonElement>("[data-switch]")!.click();
    expect(onSwitch).toHaveBeenLastCalledWith({ kind: "identity", identity: { webId: OTHER, issuer: "https://other.example/", name: "Sam" } });
    box.querySelector<HTMLButtonElement>("#switch-another")!.click();
    expect(onSwitch).toHaveBeenLastCalledWith({ kind: "another" });
    box.querySelector<HTMLButtonElement>("#switch-provider")!.click();
    expect(onSwitch).toHaveBeenLastCalledWith({ kind: "provider" });
  });

  it("forgets one with the ×, without switching", () => {
    const { box, onSwitch } = mounted();
    box.querySelector<HTMLButtonElement>("[data-forget]")!.click();
    expect(listIdentities().map((i) => i.webId)).toEqual([WEBID]);
    expect(box.querySelector("[data-switch]")).toBeNull();
    expect(box.querySelector("#switch-forget-all")).toBeNull();
    expect(box.querySelector("#switch-others")).toBeNull();
    expect(onSwitch).not.toHaveBeenCalled();
  });

  it("forgets the others with one line, and keeps the signed-in one", () => {
    const { box } = mounted();
    box.querySelector<HTMLButtonElement>("#switch-forget-all")!.click();
    expect(listIdentities().map((i) => i.webId)).toEqual([WEBID]);
  });
});
