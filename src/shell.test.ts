import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderShell, tabsFor, bindShell, passwordLink } from "./shell";
import { identities } from "./lib/auth";

const WEBID = "https://pod.example/neil/profile/card#me";

vi.mock("./lib/auth", async () => {
  const { createIdentities } = await import("solid-kit-core");
  return { identities: createIdentities("backoffice:identities") };
});

/** The shell as drawn and bound, in the document (the menu is a custom element: it draws once connected). */
function shell(todo = 0, onLogout = vi.fn(), onSwitch = vi.fn()) {
  const box = document.createElement("div");
  box.innerHTML = renderShell({ webId: WEBID, name: "Neil", tabs: tabsFor({ name: "places", path: "" }), todo, body: "" });
  document.body.replaceChildren(box);
  bindShell(box, onLogout, onSwitch);
  return { box, onLogout, onSwitch };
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

describe("you, under the avatar (solid-kit-core's <solid-account>)", () => {
  beforeEach(() => localStorage.clear());

  it("holds your name, your WebID, the way to You, and Sign out", () => {
    const { box, onLogout } = shell();
    const pop = box.querySelector(".account-pop")!;
    expect(pop.textContent).toContain("Neil");
    expect(pop.querySelector<HTMLElement>(".meta[title]")!.title).toBe(WEBID);
    expect(pop.querySelector('a[href="#/you"]')!.textContent).toContain("Your name, agent and inbox");
    expect(box.querySelector(".avatar-dot")).toBeNull();
    pop.querySelector<HTMLButtonElement>('[data-action="signout"]')!.click();
    expect(onLogout).toHaveBeenCalledOnce();
  });

  it("puts a dot on the avatar while a step of You is left to do", () => {
    const { box } = shell(1);
    expect(box.querySelector(".avatar-dot")).not.toBeNull();
    expect(box.querySelector(".account-pop")!.textContent).toContain("1 to do");
    expect(box.querySelector("summary")!.getAttribute("aria-label")).toContain("1 to do");
  });

  it("writes the name and the steps left into the HTML, so a quiet redraw sees them change", () => {
    const html = (name: string, todo: number) =>
      renderShell({ webId: WEBID, name, tabs: tabsFor({ name: "places", path: "" }), todo, body: "" });
    expect(html("Neil", 0)).not.toBe(html("Neil Armstrong", 0));
    expect(html("Neil", 0)).not.toBe(html("Neil", 1));
  });
});

describe("Change password", () => {
  it("is a plain link to the issuer's account page, never a field", async () => {
    expect(passwordLink("https://pod.example/.account/")).toEqual([{ label: "Change password", href: "https://pod.example/.account/" }]);
    expect(passwordLink(null)).toEqual([]);
    const box = document.createElement("div");
    box.innerHTML = renderShell({ webId: WEBID, name: "Neil", tabs: tabsFor({ name: "places", path: "" }), todo: 0, body: "" });
    document.body.replaceChildren(box);
    bindShell(box, vi.fn(), vi.fn(), Promise.resolve("https://pod.example/.account/"));
    await Promise.resolve();
    const link = [...box.querySelectorAll<HTMLAnchorElement>(".account-pop a")].find((a) => a.textContent?.includes("Change password"));
    expect(link?.getAttribute("href")).toBe("https://pod.example/.account/");
    expect(box.querySelector(".account-pop input[type=password]")).toBeNull();
  });
  it("is absent when the provider lists no account page", () => {
    expect(shell().box.querySelector(".account-pop")!.textContent).not.toContain("Change password");
  });
});

describe("Other WebIDs, listed in the account menu", () => {
  const OTHER = "https://other.example/sam/profile/card#me";
  const SAM = { webId: OTHER, issuer: "https://other.example/", name: "Sam" };
  beforeEach(() => {
    localStorage.clear();
    identities.remember(SAM);
    identities.remember({ webId: WEBID, issuer: "https://pod.example/", name: "Neil" });
  });

  it("lists the others from the backoffice's own list, not the current one", () => {
    const { box } = shell();
    const list = box.querySelector(".switch-list")!;
    expect(list.textContent).toContain("Sam");
    expect(list.textContent).not.toContain("Neil");
    expect(localStorage.getItem("backoffice:identities")).toContain(OTHER);
  });

  it("hands the chosen identity over, and the two other ways", () => {
    const { box, onSwitch } = shell();
    box.querySelector<HTMLButtonElement>(".switch-pick")!.click();
    expect(onSwitch).toHaveBeenLastCalledWith({ kind: "identity", identity: SAM });
    box.querySelector<HTMLButtonElement>('[data-action="another"]')!.click();
    expect(onSwitch).toHaveBeenLastCalledWith({ kind: "another" });
    box.querySelector<HTMLButtonElement>('[data-action="provider"]')!.click();
    expect(onSwitch).toHaveBeenLastCalledWith({ kind: "provider" });
  });

  it("forgets one with the ×, without switching", () => {
    const { box, onSwitch } = shell();
    box.querySelector<HTMLButtonElement>(".switch-forget")!.click();
    expect(identities.list().map((i) => i.webId)).toEqual([WEBID]);
    expect(box.querySelector(".switch-list")).toBeNull();
    expect(onSwitch).not.toHaveBeenCalled();
  });
});
