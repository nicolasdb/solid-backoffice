import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Hooks } from "./version";

const pod = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("./lib/auth", () => pod);

const page = (js: string, extra = "") =>
  `<!doctype html><html><head><script type="module" crossorigin src="/assets/main-${js}.js"></script>
   <link rel="stylesheet" href="/assets/main-1.css"><meta name="app-version" content="x${extra}"></head><body><div id="app"></div></body></html>`;

/** What the server serves at `/`; null: no answer. */
let served: string | null;
let hidden = false;
let typed = false;
let writing = false;
const reload = vi.fn();
const fetched = vi.fn();
const listeners: [EventTarget, string, EventListenerOrEventListenerObject][] = [];
let version: typeof import("./version");

const bar = () => document.querySelector<HTMLElement>(".version-bar");
const words = () => bar()?.querySelector("p")?.textContent ?? null;
const press = (name: string) =>
  [...bar()!.querySelectorAll("button")].find((b) => b.textContent === name)!.click();
/** A change that would write nothing itself. */
const sameVersion = () => version.change(async () => {});
const later = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const comeBack = async () => {
  document.dispatchEvent(new Event("visibilitychange"));
  await later(0);
};

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  served = page("OLD");
  hidden = typed = writing = false;
  reload.mockClear();
  fetched.mockClear();
  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    fetched(url, init);
    if (served === null) throw new TypeError("Failed to fetch");
    return new Response(served, { status: 200 });
  });
  for (const target of [window, document]) {
    const add = target.addEventListener.bind(target);
    vi.spyOn(target, "addEventListener").mockImplementation(((type: string, fn: EventListenerOrEventListenerObject | null, options?: boolean) => {
      listeners.push([target, type, fn!]);
      add(type, fn!, options);
    }) as typeof target.addEventListener);
  }
  document.head.innerHTML = `<script type="module" src="/assets/main-OLD.js"></script><link rel="stylesheet" href="/assets/main-1.css">`;
  document.body.innerHTML = `<div id="app"></div>`;
  version = await import("./version");
  const hooks: Hooks = { unsaved: () => typed, sending: () => writing, reload };
  version.watchVersion(hooks);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  for (const [target, type, fn] of listeners.splice(0)) target.removeEventListener(type, fn);
  document.head.innerHTML = document.body.innerHTML = "";
});

describe("when it asks", () => {
  it("asks every ten minutes in view, past the browser's cache, and never while hidden", async () => {
    await later(version.EVERY_MS);
    expect(fetched).toHaveBeenCalledTimes(1);
    expect(fetched).toHaveBeenCalledWith("/", expect.objectContaining({ cache: "reload" }));
    hidden = true;
    await later(24 * 60 * 60_000);
    expect(fetched).toHaveBeenCalledTimes(1);
    hidden = false;
    served = page("NEW");
    await comeBack();
    expect(fetched).toHaveBeenCalledTimes(2);
    expect(words()).toMatch(/^Another version/);
  });

  it("asks at most once a minute, however often one comes back to the tab", async () => {
    await comeBack();
    expect(fetched).not.toHaveBeenCalled();
    await later(version.GAP_MS);
    for (let i = 0; i < 5; i++) await comeBack();
    expect(fetched).toHaveBeenCalledTimes(1);
  });
});

it("asks when the network is back", async () => {
  await later(version.GAP_MS);
  window.dispatchEvent(new Event("online"));
  expect(fetched).toHaveBeenCalledTimes(1);
});

describe("what counts as another version", () => {
  const seen = async (html: string | null) => {
    served = html;
    await later(version.EVERY_MS);
    return words();
  };
  it("not the same code built again", async () => expect(await seen(page("OLD", " another commit"))).toBeNull());
  it("other files, newer or older", async () => expect(await seen(page("OLDER"))).toMatch(/^Another version/));
  it("not a server that does not answer", async () => expect(await seen(null)).toBeNull());
  it("not a page that is not the app", async () => expect(await seen("<h1>Sign in to this Wi-Fi</h1>")).toBeNull());
  it("goes away when the server is put back as it was", async () => {
    await seen(page("NEW"));
    expect(await seen(page("OLD"))).toBeNull();
  });
});

describe("the message", () => {
  beforeEach(async () => {
    served = page("NEW");
    await later(version.EVERY_MS);
  });

  it("is first in the page, is read aloud, and reloads only when pressed", async () => {
    expect(document.body.firstElementChild).toBe(bar());
    expect(document.querySelector('[role="status"]')!.textContent).toBe(words());
    await later(60 * 60_000);
    expect(reload).not.toHaveBeenCalled();
    press("Reload");
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("does not lose text: it says so first, and reloads on a second press", () => {
    typed = true;
    press("Reload");
    expect(reload).not.toHaveBeenCalled();
    expect(words()).toMatch(/not saved/);
    press("Reload anyway");
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("waits for a change under way, whatever is on screen by then", async () => {
    const { bindActions } = await import("./item-actions");
    served = page("OLD");
    let finish!: (r: Response) => void;
    pod.authFetch.mockReset().mockImplementation(() => new Promise((go) => (finish = go)));
    const root = document.createElement("div");
    root.innerHTML = `<div id="change-form"><button id="delete-confirm"></button></div>`;
    const url = "https://pod.example/ines/a.md";
    const state: { change: import("./item-actions").Change | null } = { change: { kind: "delete", url, count: 0, progress: null, error: null } };
    const done = vi.fn();
    bindActions(root, url, state, { webId: "", podUrl: "https://pod.example/ines/", folders: [] }, { changed() {}, done });
    root.querySelector<HTMLElement>("#delete-confirm")!.click();
    await later(0);
    expect(pod.authFetch).toHaveBeenCalled();
    state.change = null; // another folder opened
    served = page("NEW");
    await later(version.EVERY_MS);
    press("Reload");
    expect(reload).not.toHaveBeenCalled();
    expect(words()).toMatch(/still being made/);
    finish(new Response(null, { status: 500 }));
    await later(0);
    press("Reload");
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("does not cut a write short", () => {
    writing = true;
    press("Reload");
    press("Reload");
    expect(reload).not.toHaveBeenCalled();
  });

  it("says that nothing was changed, once a change was refused", async () => {
    await expect(sameVersion()).rejects.toThrow(/^Nothing was changed/);
    expect(words()).toMatch(/^Nothing was changed/);
  });
});

describe("before a change", () => {
  it("asks now, and stops it when another version is online", async () => {
    await expect(sameVersion()).resolves.toBeUndefined();
    served = page("NEW");
    await expect(sameVersion()).rejects.toThrow(/reload/);
  });

  it("lets it through when the server does not answer, unless another version was already seen", async () => {
    served = null;
    await expect(sameVersion()).resolves.toBeUndefined();
    served = page("NEW");
    await expect(sameVersion()).rejects.toThrow();
    served = null;
    await expect(sameVersion()).rejects.toThrow();
  });

  describe("while it waits for the answer", () => {
    let answer: () => void;
    const action = vi.fn(async () => {});
    beforeEach(() => {
      action.mockClear();
      document.body.insertAdjacentHTML("beforeend", `<button id="save">Save</button><button id="drawer-close">✕</button><input id="field">`);
      vi.stubGlobal("fetch", () => new Promise<Response>((go) => (answer = () => go(new Response(served)))));
    });
    const start = () => version.change(action).then(() => "done", (err: Error) => err.message);
    /** A click as an inert page gives it: on the root, with only its place on the screen. */
    const clickOn = (id: string) => {
      document.elementFromPoint = () => (document.body.inert ? null : document.getElementById(id));
      document.documentElement.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    };

    it("takes no input, then gives the focus back; another press on Save changes nothing", async () => {
      document.getElementById("save")!.focus();
      const ends = start();
      expect(document.body.inert).toBe(true);
      const { busy } = await import("./ui/typing");
      expect(busy(document.createElement("div")), "a quiet redraw waits").toBe(true);
      clickOn("save");
      clickOn("field");
      expect(document.body.inert).toBe(true);
      document.getElementById("save")!.blur();
      answer();
      expect(await ends).toBe("done");
      expect(action).toHaveBeenCalledTimes(1);
      expect(document.body.inert).toBe(false);
      expect(document.activeElement!.id).toBe("save");
    });

    it("does not take the press that started it for one that closes", async () => {
      document.elementFromPoint = () => document.getElementById("drawer-close"); // by keyboard, a click is at 0, 0
      let ends!: Promise<string>;
      document.getElementById("save")!.addEventListener("click", () => (ends = start()));
      document.getElementById("save")!.click();
      answer();
      expect(await ends).toBe("done");
    });

    it.each([
      ["closing", () => clickOn("drawer-close")],
      ["Escape", () => void document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))],
      ["Back", () => history.replaceState(null, "", "#/c")],
    ])("%s meanwhile writes nothing", async (_, leave) => {
      const closed = vi.fn();
      document.getElementById("drawer-close")!.addEventListener("click", closed);
      const ends = start();
      leave();
      answer();
      expect(await ends).toMatch(/^Nothing was changed: you closed it or left/);
      expect(action).not.toHaveBeenCalled();
      expect(closed).toHaveBeenCalledTimes(_ === "closing" ? 1 : 0);
      history.replaceState(null, "", "/");
    });
  });

  it("stops an action bound with run before its first write, except one marked for any version", async () => {
    const { run, ANY_VERSION } = await import("./bind");
    served = page("NEW");
    const action = vi.fn(async () => {});
    const button = document.createElement("button");
    await run(button, action, () => {});
    expect(action).not.toHaveBeenCalled();
    expect(button.disabled).toBe(false);
    await run(button, action, () => {}, ANY_VERSION);
    expect(action).toHaveBeenCalledTimes(1);
  });
});

describe("the buttons that do not go through run", () => {
  const url = "https://pod.example/ines/notes/";
  const root = document.createElement("div");
  beforeEach(() => {
    served = page("NEW");
    pod.authFetch.mockReset();
  });
  const refused = async (error: () => string | null) => {
    await later(0);
    expect(error()).toMatch(/^Nothing was changed/);
    expect(pod.authFetch).not.toHaveBeenCalled();
  };

  it("Save in the access panel", async () => {
    const { bindAccess } = await import("./access-panel");
    root.innerHTML = `<form id="access"><button id="access-save"></button></form>`;
    const draft = { url, visibility: "me", agents: [], dirty: true, error: null } as unknown as Parameters<typeof bindAccess>[1];
    bindAccess(root, draft, {} as Parameters<typeof bindAccess>[2], { changed() {}, saved() {}, open() {} });
    root.querySelector("form")!.dispatchEvent(new Event("submit", { cancelable: true }));
    await refused(() => draft.error);
    expect(draft.dirty).toBe(true);
  });

  it("Save in the technical rules, the text kept", async () => {
    const { bindRules, startRaw } = await import("./raw-rules");
    root.innerHTML = `<textarea id="raw-acl"></textarea><button id="raw-save"></button>`;
    const draft = { url, aclUrl: `${url}.acl`, turtle: "", basedOn: '"1"' } as unknown as Parameters<typeof bindRules>[1];
    const raw = { ...startRaw(draft), text: "# mine", armed: true };
    bindRules(root, draft, raw, "https://pod.example/ines/profile/card#me", { changed() {}, saved() {}, toggled() {}, edit() {}, cancel() {} });
    root.querySelector<HTMLElement>("#raw-save")!.click();
    await refused(() => raw.error);
    expect(raw.text).toBe("# mine");
  });

  it.each(["rename", "move", "delete"] as const)("%s in the menu", async (kind) => {
    const { bindActions } = await import("./item-actions");
    root.innerHTML =
      kind === "delete"
        ? `<div id="change-form"><button id="delete-confirm"></button></div>`
        : `<form id="change-form"><input id="rename-name" value="other"><select id="move-to"><option value="https://pod.example/ines/b/"></option></select></form>`;
    const state = { change: { kind, url, count: 0, progress: null, error: null as string | null } };
    bindActions(root, url, state, { webId: "", podUrl: "https://pod.example/ines/", folders: [] }, { changed() {}, done() {} });
    if (kind === "delete") root.querySelector<HTMLElement>("#delete-confirm")!.click();
    else root.querySelector("form")!.dispatchEvent(new Event("submit", { cancelable: true }));
    await refused(() => state.change.error);
  });
});

it("a part of the old version that does not load: no raw error, and the same message", async () => {
  served = page("NEW");
  const payload = new TypeError("Failed to fetch dynamically imported module: /assets/mermaid-1.js");
  window.dispatchEvent(Object.assign(new Event("vite:preloadError"), { payload }));
  await later(0);
  expect(payload.message).not.toMatch(/dynamically/);
  expect(words()).toMatch(/^Another version/);
});
