import { describe, it, expect, vi } from "vitest";
import { inviteOffer, sendInvite, inviteWords } from "./invite-mail";
import { parseDescriptor } from "./provider";

vi.mock("./auth", () => ({ discoverOidcIssuer: vi.fn() }));

/** The contract (solid-css-overlay docs/adr-drafts/invite-by-email.md): POST {email, collective}, credentials include; 201 {webId, pod}, 400 {error}, 401, 403, 409 {error:"exists"}, 429. */
const ENDPOINT = "https://pod.example/.account/invite/";
const COLLECTIVE = "https://pod.example/club/collective.ttl";
const answer = (status: number, body?: unknown) => vi.fn(async () => new Response(body === undefined ? null : JSON.stringify(body), { status }));

describe("sendInvite", () => {
  it("posts the JSON with the account cookie", async () => {
    const f = answer(201, { webId: "https://pod.example/ines/profile/card#me", pod: "https://pod.example/ines/" });
    await sendInvite(ENDPOINT, "ines@example.org", COLLECTIVE, f);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(ENDPOINT);
    expect(init).toMatchObject({ method: "POST", credentials: "include" });
    expect(JSON.parse(init.body as string)).toEqual({ email: "ines@example.org", collective: COLLECTIVE });
  });

  it("201: gives the new WebID and pod", async () => {
    const r = await sendInvite(ENDPOINT, "a@b.co", COLLECTIVE, answer(201, { webId: "https://pod.example/ines/profile/card#me", pod: "https://pod.example/ines/" }));
    expect(r).toEqual({ ok: true, webId: "https://pod.example/ines/profile/card#me", pod: "https://pod.example/ines/" });
  });

  it.each([
    [400, { error: "email" }, "bad", /address cannot be invited/],
    [400, { error: "collective" }, "bad", /collective's address/],
    [401, undefined, "sign-in", /Sign in/],
    [403, undefined, "not-yours", /does not own the pod/],
    [409, { error: "exists" }, "exists", /a@b\.co already has an account/],
    [429, undefined, "later", /Too many invitations/],
    [500, { error: "failed" }, "other", /answered 500.*Send it again/],
    [502, { error: "mail" }, "other", /mail to a@b\.co could not be sent/],
  ] as const)("%i: says it in plain words and fails", async (status, body, reason, words) => {
    const r = await sendInvite(ENDPOINT, "a@b.co", COLLECTIVE, answer(status, body));
    expect(r).toMatchObject({ ok: false, reason });
    expect((r as { words: string }).words).toMatch(words);
  });

  it("a 201 without a WebID grants nothing", async () => {
    const r = await sendInvite(ENDPOINT, "a@b.co", COLLECTIVE, answer(201, {}));
    expect(r.ok).toBe(false);
  });

  it("never throws when the server is down", async () => {
    const r = await sendInvite(ENDPOINT, "a@b.co", COLLECTIVE, vi.fn(async () => { throw new TypeError("fetch failed"); }));
    expect(r).toMatchObject({ ok: false, reason: "other" });
  });

  it("has words for every answer of the contract", () => {
    for (const s of [400, 401, 403, 409, 429]) expect(inviteWords(s, "a@b.co").length).toBeGreaterThan(20);
  });
});

describe("gating by the descriptor", () => {
  const ISSUER = "https://pod.example/";
  it("offers the form only when the descriptor lists invite.endpoint, on the app's site", () => {
    const withInvite = parseDescriptor(ISSUER, { invite: { endpoint: ENDPOINT } });
    expect(inviteOffer(ISSUER, withInvite, "https://pod.example")).toBe(ENDPOINT);
    expect(inviteOffer(ISSUER, parseDescriptor(ISSUER, {}), "https://pod.example")).toBeNull();
    expect(inviteOffer(ISSUER, null, "https://pod.example")).toBeNull();
  });
  it("offers nothing when the cookie would not be sent", () => {
    expect(inviteOffer(ISSUER, parseDescriptor(ISSUER, { invite: { endpoint: ENDPOINT } }), "https://elsewhere.example")).toBeNull();
  });
  it("drops an endpoint on another origin", () => {
    expect(parseDescriptor(ISSUER, { invite: { endpoint: "https://evil.example/send" } })!.invite).toBeNull();
  });
});
