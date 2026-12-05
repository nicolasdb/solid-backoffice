import { describe, it, expect } from "vitest";
import { describeMessage, shortType } from "./inbox-words";

const POD = "https://pod.example/hs/";
const AS = "https://www.w3.org/ns/activitystreams#";
const SYN = "https://pod.example/syntonie/profile/card#me";
const base = { url: POD + "inbox/a", type: "other" as const, rawType: null, actor: SYN, object: null, target: null, summary: null, published: null, problem: null };
const say = (over = {}, names = new Map<string, string>()) => describeMessage({ ...base, ...over }, names, POD);

describe("describeMessage", () => {
  it("says Accept with the actor's name, or its short address", () => {
    expect(say({ rawType: AS + "Accept" }, new Map([[SYN, "Syntonie"]]))).toBe("Syntonie accepted you.");
    expect(say({ rawType: AS + "Accept" })).toBe("pod.example/syntonie/profile/card#me accepted you.");
  });
  it("says Reject, Remove and Move", () => {
    expect(say({ rawType: AS + "Reject" }, new Map([[SYN, "S"]]))).toBe("S refused your request.");
    expect(say({ rawType: AS + "Remove" }, new Map([[SYN, "S"]]))).toBe("S removed you.");
    expect(say({ rawType: AS + "Move", target: "https://pod.example/syntonie/collective.ttl#s" }, new Map([[SYN, "S"]])))
      .toBe("S moved to pod.example/syntonie/collective.ttl#s.");
  });
  it("keeps a generic line with the short type for an unknown type", () => {
    expect(say({ rawType: "https://example.org/ns#Like" })).toBe("A message of type Like.");
    expect(shortType(null)).toBe("unknown");
  });
});
