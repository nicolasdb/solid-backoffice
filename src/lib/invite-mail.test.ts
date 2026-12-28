import { describe, it, expect, vi } from "vitest";
import { inviteOffer, sendInvite } from "./invite-mail";
import { parseDescriptor } from "./provider";

vi.mock("./auth", () => ({ discoverOidcIssuer: vi.fn() }));

/** The contract (solid-css-overlay docs/adr-drafts/invite-by-email.md): POST {email, collective}, credentials include; 202 {}, 400, 401, 403, 429 and 502 with {error}. */
const ENDPOINT = "https://pod.example/.account/invite/";
const COLLECTIVE = "https://pod.example/club/collective.ttl";
const answer = (status: number, body?: unknown) => vi.fn(async () => new Response(body === undefined ? null : JSON.stringify(body), { status }));

describe("sendInvite", () => {
  it("posts the JSON with the account cookie, and 202 is enough", async () => {
    const f = answer(202, {});
    await sendInvite(ENDPOINT, "ines@example.org", COLLECTIVE, f);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(ENDPOINT);
    expect(init).toMatchObject({ method: "POST", credentials: "include" });
    expect(JSON.parse(init.body as string)).toEqual({ email: "ines@example.org", collective: COLLECTIVE });
  });

  it.each([
    [400, { error: "email" }, /address cannot be invited/],
    [400, { error: "collective" }, /collective's address/],
    [401, { error: "sign in" }, /Sign in to the collective's own account/],
    [403, { error: "not your collective" }, /as the owner of this collective/],
    [429, { error: "account" }, /from this account this hour/],
    [429, { error: "address" }, /a@b\.co has already been sent several/],
    [429, { error: "server" }, /server has sent all/],
    [429, undefined, /this hour/],
    [500, { error: "failed" }, /could not be sent \(500\)/],
    [502, { error: "mail" }, /mail to a@b\.co could not be sent/],
  ] as const)("%i %o: throws in plain words", async (status, body, words) => {
    await expect(sendInvite(ENDPOINT, "a@b.co", COLLECTIVE, answer(status, body))).rejects.toThrow(words);
  });

  it("says it does not know when the server never answered", async () => {
    const down = vi.fn(async () => { throw new TypeError("fetch failed"); });
    await expect(sendInvite(ENDPOINT, "a@b.co", COLLECTIVE, down)).rejects.toThrow(/may or may not have been sent/);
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
