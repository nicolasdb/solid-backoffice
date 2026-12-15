/**
 * Invite by email — **provider-specific** (solid-css-overlay's `/.account/invite/`,
 * contract in solid-css-overlay `docs/adr-drafts/invite-by-email.md`). Detected, not listed: it
 * is offered only when the issuer's `/.well-known/css/provider.json` lists
 * `invite.endpoint` and this app is on the issuer's site (so the account
 * cookie is sent). The endpoint is called on the issuer's own origin only
 * (`parseDescriptor` drops any other). Any other Solid server shows nothing.
 *
 * The server makes the account and the pod and mails one set-password link;
 * what this app then writes on the collective's pod is `acceptAhead`
 * (`admin.ts`), never here.
 */
import { discoverOidcIssuer } from "./auth";
import { orNull, readDescriptor, sameSite, type Descriptor } from "./provider";

/** The endpoint to offer, or null: no `invite` in the descriptor, or a cookie that would not be sent. */
export function inviteOffer(issuer: string, descriptor: Descriptor | null, appOrigin: string): string | null {
  return descriptor?.invite && sameSite(appOrigin, issuer) ? descriptor.invite : null;
}

/** The invite endpoint for a collective's owner, or null for any reason. */
export async function inviteEndpoint(owner: string): Promise<string | null> {
  return orNull(
    (async () => {
      const issuer = await discoverOidcIssuer(owner);
      return inviteOffer(issuer, await readDescriptor(issuer), window.location.origin);
    })()
  );
}

export type InviteResult =
  | { ok: true; webId: string; pod: string | null }
  | { ok: false; reason: "bad" | "sign-in" | "not-yours" | "exists" | "later" | "other"; words: string };

/** A plain-words line for each answer of the contract; `detail` is the server's own `error`, when it gave one. */
export function inviteWords(status: number, email: string, detail?: string): string {
  switch (status) {
    case 400:
      return detail === "collective"
        ? "The server does not recognise this collective's address, so nothing was sent."
        : "That address cannot be invited. Check it and try again.";
    case 401:
      return "Sign in to the collective's own account to invite by email: the server does not see it signed in.";
    case 403:
      return "This account does not own the pod that holds this collective, so it cannot invite for it.";
    case 409:
      return `${email} already has an account. Send them the invitation link instead.`;
    case 429:
      return "Too many invitations from this account this hour, counting the ones that were refused. Try again later.";
    default:
      // The account may exist already: the server picks up there when the same address is sent again.
      return detail === "mail"
        ? `The mail to ${email} could not be sent. Try again later: the server picks up where it stopped.`
        : `The server answered ${status}, so the invitation may be half made. Send it again: the server picks up where it stopped.`;
  }
}

/** `POST <endpoint>` per the contract: the owner's account cookie travels with it. Never throws. */
export async function sendInvite(
  endpoint: string,
  email: string,
  collective: string,
  fetchImpl: typeof fetch = (...a) => fetch(...a)
): Promise<InviteResult> {
  let res: Response;
  try {
    res = await fetchImpl(endpoint, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, collective }),
    });
  } catch {
    return { ok: false, reason: "other", words: "No answer from the server, so the invitation may or may not have been sent. Try again: if it says they already have an account, send them the invitation link. If this happens every time, the server may not allow invitations from this address." };
  }
  const body = (await res.json().catch(() => null)) as { webId?: unknown; pod?: unknown; error?: unknown } | null;
  if (res.status === 201 && typeof body?.webId === "string") {
    return { ok: true, webId: body.webId, pod: typeof body.pod === "string" ? body.pod : null };
  }
  if (res.status === 201) {
    return {
      ok: false,
      reason: "other",
      words: "The invitation was sent, but the server did not say who it is for, so nothing was granted. Accept their request when it arrives: that finishes it.",
    };
  }
  const reason = ({ 400: "bad", 401: "sign-in", 403: "not-yours", 409: "exists", 429: "later" } as const)[res.status as 400] ?? "other";
  return { ok: false, reason, words: inviteWords(res.status, email, typeof body?.error === "string" ? body.error : undefined) };
}
