// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";

/** The set-up step on Collectives: when it shows, and what the form reads. The writes are src/lib/setup.test.ts's. */
vi.mock("./lib/setup", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./lib/setup")>()),
  setUpCollective: vi.fn(),
}));

const { renderCollectivesView } = await import("./collectives");
const { choicesFrom, renderSetupStep } = await import("./setup-view");

const empty = {
  run: null,
  runError: null,
  profile: { name: null, memberOf: [], delegates: [], inbox: null },
  unadvertisedInbox: null,
  collectives: [],
  broken: [],
  other: [],
};

function form(values: Record<string, string>, sharing = false): HTMLFormElement {
  document.body.innerHTML = renderSetupStep();
  const f = document.querySelector<HTMLFormElement>("#setup-form")!;
  for (const [k, v] of Object.entries(values)) (f.elements.namedItem(k) as HTMLInputElement).value = v;
  (f.elements.namedItem("sharing") as HTMLInputElement).checked = sharing;
  return f;
}

describe("the set-up step", () => {
  it("shows only to an account that runs no collective", () => {
    const view = (over: object) => renderCollectivesView({ ...empty, ...over } as never);
    expect(view({})).toContain("Set up a collective on this pod");
    expect(view({ runError: "broken" })).not.toContain("Set up a collective on this pod");
  });

  it("says the short name is permanent", () => {
    expect(renderSetupStep()).toMatch(/cannot be changed later/);
  });

  it("reads membership only, without agents", () => {
    const f = form({ title: "Maps", slug: "maps", agent: "https://x.example/a#me" });
    expect(choicesFrom(f)).toEqual({ slug: "maps", name: "Maps", sharing: false });
  });

  it("reads the agent and the confronters with sharing, and refuses a bad WebID", () => {
    const f = form({ title: "Maps", slug: "maps", agent: "https://x.example/a#me", confronters: "https://x.example/b#me\nhttps://x.example/c#me" }, true);
    expect(choicesFrom(f)).toMatchObject({ sharing: true, agent: "https://x.example/a#me", confronters: ["https://x.example/b#me", "https://x.example/c#me"] });
    expect(() => choicesFrom(form({ title: "Maps", slug: "maps", agent: "nope" }, true))).toThrow(/WebID/);
    expect(() => choicesFrom(form({ title: "Maps", slug: "Maps!" }))).toThrow(/lowercase/);
  });
});
