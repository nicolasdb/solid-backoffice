/**
 * Invite by email — **provider-specific** (solid-css-overlay's `/.account/invite/`,
 * contract in solid-css-overlay `docs/adr-drafts/invite-by-email.md`). Detected, not listed: it
 * is offered only when the issuer's `/.well-known/css/provider.json` lists
 * `invite.endpoint` and this app is on the issuer's site (so the account
 * cookie is sent). The endpoint is called on the issuer's own origin only
 * (`parseDescriptor` drops any other). Any other Solid server shows nothing.
 *
 * The server mails the collective's invitation link, the one shown beside the
 * form, and creates nothing: the person makes their own account, asks to
 * join, and is accepted like anyone else.
 */
import { discoverOidcIssuer } from "./auth";
import { readDescriptor, sameSite, type Descriptor } from "./provider";

/** The endpoint to offer, or null: no `invite` in the descriptor, or a cookie that would not be sent. */
export function inviteOffer(issuer: string, descriptor: Descriptor | null, appOrigin: string): string | null {
  return descriptor?.invite && sameSite(appOrigin, issuer) ? descriptor.invite : null;
}

/** The invite endpoint for a collective's owner, or null for any reason. */
export async function inviteEndpoint(owner: string): Promise<string | null> {
  try {
    const issuer = await discoverOidcIssuer(owner);
    return inviteOffer(issuer, await readDescriptor(issuer), window.location.origin);
  } catch {
    return null;
  }
}

/** Why nothing was sent, in plain words; `detail` is the server's own `error`, when it gave one. */
function refusal(status: number, email: string, detail: unknown): string {
  switch (status) {
    case 400:
      return detail === "email"
        ? "That address cannot be invited. Check it and try again."
        : "The server does not recognise this collective's address, so nothing was sent.";
    case 401:
      return "Sign in to the collective's own account on its provider to invite by email: the server does not see it signed in.";
    case 403:
      return "The server does not see this account as the owner of this collective, so nothing was sent.";
    case 429:
      return detail === "address"
        ? `${email} has already been sent several invitations today. Try again tomorrow, or send them the invitation link yourself.`
        : detail === "server"
          ? "The server has sent all the invitations it may send today. Try again tomorrow, or send the invitation link yourself."
          : "Too many invitations from this account this hour. Try again later, or send the invitation link yourself.";
    default:
      return `The mail to ${email} could not be sent (${status}). Try again later, or send them the invitation link yourself.`;
  }
}

/** `POST <endpoint>` per the contract: the owner's account cookie travels with it. Throws, in plain words, when no mail went out. */
export async function sendInvite(
  endpoint: string,
  email: string,
  collective: string,
  fetchImpl: typeof fetch = (...a) => fetch(...a)
): Promise<void> {
  let res: Response;
  try {
    res = await fetchImpl(endpoint, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, collective }),
    });
  } catch {
    throw new Error("No answer from the server, so the invitation may or may not have been sent. If this happens every time, send the invitation link yourself.");
  }
  if (res.ok) return;
  const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
  throw new Error(refusal(res.status, email, body?.error));
}
