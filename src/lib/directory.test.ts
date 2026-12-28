import { describe, it, expect, vi } from "vitest";
import { findCollectives, parseMatches } from "./directory";

const DIRECTORY = "https://map.example/";
const VULCA = {
  id: "network_vulca",
  name: "Vulca",
  description: "Makers on the move",
  collective: "https://vulca.pod.example/collective.ttl",
};
const answer = (...collectives: unknown[]) => JSON.stringify({ collectives });

describe("findCollectives", () => {
  it("sends the text alone, without credentials", async () => {
    const fetchFn = vi.fn(async (_url: string, _init?: RequestInit) => new Response(answer(VULCA)));
    const got = await findCollectives(DIRECTORY, "vul & ça", fetchFn as typeof fetch);
    expect(got).toEqual([{ id: "network_vulca", name: "Vulca", description: "Makers on the move", address: VULCA.collective }]);
    const [url, init] = fetchFn.mock.calls[0];
    expect(new URL(url).origin + new URL(url).pathname).toBe("https://map.example/api/collectives");
    expect([...new URL(url).searchParams]).toEqual([["q", "vul & ça"]]);
    expect(init).toMatchObject({ credentials: "omit", referrerPolicy: "no-referrer" });
  });

  it("keeps the path of a directory that has one", async () => {
    const fetchFn = vi.fn(async (_url: string) => new Response(answer()));
    expect(await findCollectives("https://example.org/map/", "vulca", fetchFn as typeof fetch)).toEqual([]);
    expect(fetchFn.mock.calls[0][0]).toBe("https://example.org/map/api/collectives?q=vulca");
  });

  it("says apart a directory that cannot be reached and one whose answer cannot be used, each with a way forward", async () => {
    const ask = (fetchFn: () => Promise<Response>) => findCollectives(DIRECTORY, "vulca", fetchFn as typeof fetch);
    await expect(ask(async () => { throw new TypeError("Failed to fetch"); })).rejects.toThrow(/map\.example could not be reached.*paste the invitation link/);
    await expect(ask(async () => new Response("<!doctype html>"))).rejects.toThrow(/cannot be used\. .*paste the invitation link/);
    await expect(ask(async () => new Response(answer(VULCA), { status: 500 }))).rejects.toThrow(/cannot be used \(500\)/);
  });
});

describe("parseMatches", () => {
  it("drops what is not a collective at a plain https address, and keeps the rest", () => {
    const bad = [
      null,
      "vulca",
      { ...VULCA, name: "  " },
      { ...VULCA, id: 3 },
      { ...VULCA, collective: undefined },
      { ...VULCA, collective: "http://vulca.pod.example/collective.ttl" },
      { ...VULCA, collective: "javascript:alert(1)" },
      { ...VULCA, collective: 'https://x.example/"><script>' },
      { ...VULCA, collective: "https://vulca.pod.example@evil.example/collective.ttl" },
    ];
    expect(parseMatches(answer(...bad, { ...VULCA, description: null }))).toEqual([
      { id: "network_vulca", name: "Vulca", description: null, address: VULCA.collective },
    ]);
    expect(parseMatches(answer(...bad))).toBeNull();
  });

  it("tells an empty list from an answer of another shape", () => {
    expect(parseMatches(answer())).toEqual([]);
    for (const text of ["", "null", "[]", "{}", '{"collectives":{}}']) expect(parseMatches(text)).toBeNull();
  });

  it("caps the list and the words", () => {
    const many = parseMatches(answer(...Array(50).fill({ ...VULCA, name: "n".repeat(500), description: "d".repeat(5000) })))!;
    expect(many).toHaveLength(10);
    expect(many[0].name).toHaveLength(120);
    expect(many[0].description).toHaveLength(240);
  });
});
