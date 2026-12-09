import { describe, it, expect } from "vitest";
import { switchTarget } from "./switch";

const ME = "https://pod.example/neil/profile/card#me";
const SAM = { webId: "https://other.example/sam/profile/card#me", issuer: "https://other.example/", name: "Sam" };
const remembered = [{ webId: ME, issuer: "https://pod.example/", name: "Neil" }, SAM];

describe("where a choice in the account menu goes", () => {
  it("sends a remembered WebID as itself, so core can switch silently", () => {
    expect(switchTarget({ kind: "identity", identity: SAM }, remembered, ME)).toEqual(SAM);
  });

  it("sends Another WebID to the current provider, as a string: its own picker", () => {
    expect(switchTarget({ kind: "another" }, remembered, ME)).toBe("https://pod.example/");
  });

  it("asks where for Another provider, or when the current provider is not known yet", () => {
    expect(switchTarget({ kind: "provider" }, remembered, ME)).toBeNull();
    expect(switchTarget({ kind: "another" }, [{ ...remembered[0], issuer: "" }], ME)).toBeNull();
    expect(switchTarget({ kind: "another" }, [], ME)).toBeNull();
  });
});
