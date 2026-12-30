import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { bindCopy, copyable } from "./steps";
import { isDrawn } from "./ui/drawn.fixture";

describe("a copy that fails", () => {
  const address = "https://pod.example/amina/notes/a.md";
  const clipboard = (value: unknown) => Object.defineProperty(navigator, "clipboard", { value, configurable: true });
  const message = () => document.querySelector(".toast-message")?.textContent;

  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  it.each([
    ["there is no clipboard", undefined],
    ["the browser refuses", { writeText: () => Promise.reject(new DOMException("no", "NotAllowedError")) }],
  ])("says so when %s, and shows the address until it is dismissed", async (_why, value) => {
    clipboard(value);
    document.body.innerHTML = copyable(address, "Copied.");
    bindCopy(document.body);
    document.querySelector<HTMLButtonElement>("[data-copy]")!.click();
    await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000);
    expect(message()).toBe(`Not copied. Select this and copy it: ${address}`);
    document.querySelector<HTMLButtonElement>(".toast-close")!.click();
    expect(message()).toBeUndefined();
  });

  it("selects what to copy alone, without the words, when it is clicked", async () => {
    clipboard(undefined);
    document.body.innerHTML = copyable(address, "Copied.");
    bindCopy(document.body);
    document.querySelector<HTMLButtonElement>("[data-copy]")!.click();
    await vi.advanceTimersByTimeAsync(0);
    document.querySelector<HTMLElement>(".toast-message > *")!.click();
    expect(getSelection()!.toString()).toBe(address);
  });

  it("lets the message of a copy that worked go by itself", async () => {
    clipboard({ writeText: async () => undefined });
    document.body.innerHTML = copyable(address, "Address copied.");
    bindCopy(document.body);
    document.querySelector<HTMLButtonElement>("[data-copy]")!.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(message()).toBe("Address copied.");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(message()).toBeUndefined();
  });
});

describe("what the app hides with `hidden`", () => {
  // Every element the app hides (grep `hidden` in src/*.ts), a table row on a phone included.
  const parts = ["field", "stack", "actions", "people person-agent-list", "plain-list meta sharing-log", "plain-list meta move-log", "hint setup-progress", "stop-panel", "pill is-wait", "step-error error", "progress", "meta"]
    .map((c) => `<div class="${c}" data-part></div>`)
    .concat(`<table class="members"><tbody><tr data-member="x" data-part></tr></tbody></table>`);

  it("is not drawn, whatever its class says", () => {
    document.body.innerHTML = parts.join("");
    const all = [...document.querySelectorAll<HTMLElement>("[data-part]")];
    expect(all.filter((el) => !isDrawn(el))).toEqual([]);
    all.forEach((el) => (el.hidden = true));
    expect(all.filter(isDrawn).map((el) => el.className || el.tagName)).toEqual([]);
  });
});
