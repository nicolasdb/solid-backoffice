import { afterEach, expect, it, vi } from "vitest";
import type { Hooks } from "./version";

/** What the notice's Reload is told by the app: the rest of main.ts is the robot's (test/browser/). */
const said = vi.hoisted(() => ({ hooks: null as Hooks | null, unsaved: false, sending: false }));
vi.mock("./version", () => ({ watchVersion: (hooks: Hooks) => (said.hooks = hooks), change: vi.fn() }));
vi.mock("./places", () => ({ hasUnsaved: () => said.unsaved, isSending: () => said.sending }));
vi.mock("./onboarding", () => ({ renderMembership: vi.fn() }));
vi.mock("./instance", () => ({ loadInstance: async () => {}, instance: () => ({}) }));
vi.mock("./lib/auth", () => ({ completeLogin: async () => ({ redirecting: true }), identities: {}, authFetch: vi.fn() }));

document.body.innerHTML = `<div id="app"></div>`;
await import("./main");
afterEach(() => {
  said.unsaved = said.sending = false;
  document.querySelector("#app")!.innerHTML = "";
});

it("tells Reload about a file left open in Pods, and about a field typed in", () => {
  expect(said.hooks!.unsaved()).toBe(false);
  said.unsaved = true;
  expect(said.hooks!.unsaved()).toBe(true);
  said.unsaved = false;
  document.querySelector("#app")!.innerHTML = `<input value="as drawn">`;
  expect(said.hooks!.unsaved()).toBe(false);
  document.querySelector("input")!.value = "typed";
  expect(said.hooks!.unsaved()).toBe(true);
});

it("tells Reload about files on their way", () => {
  expect(said.hooks!.sending()).toBe(false);
  said.sending = true;
  expect(said.hooks!.sending()).toBe(true);
});
