/**
 * The identities signed in on this browser, for "Switch WebID".
 *
 * localStorage only, never a pod. Three fields each, enough to draw a list:
 * the WebID, the issuer to sign in with, and the name to show. No token, no
 * session, nothing else is ever kept (what the session needs stays in the
 * sign-in library's own storage). Most recent first, at most `MAX`.
 * Forgotten only by `forgetIdentity` / `forgetAllIdentities`: signing out
 * keeps the list, as the browser keeps a list of accounts.
 */
export interface Identity {
  webId: string;
  /** The OIDC issuer; empty while it is not known (the WebID's profile names it). */
  issuer: string;
  name: string | null;
}

export const IDENTITIES_KEY = "backoffice:identities";
export const MAX_IDENTITIES = 8;

function text(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

/** Only ever the three fields, whatever was in storage. */
function clean(raw: unknown): Identity | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const webId = text(r.webId);
  if (!webId) return null;
  return { webId, issuer: text(r.issuer) ?? "", name: text(r.name) };
}

export function listIdentities(): Identity[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(IDENTITIES_KEY) ?? "[]");
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const out: Identity[] = [];
    for (const item of parsed) {
      const id = clean(item);
      if (id && !seen.has(id.webId)) {
        seen.add(id.webId);
        out.push(id);
      }
    }
    return out.slice(0, MAX_IDENTITIES);
  } catch {
    return [];
  }
}

function save(list: Identity[]): void {
  try {
    localStorage.setItem(IDENTITIES_KEY, JSON.stringify(list.slice(0, MAX_IDENTITIES).map((i) => ({ webId: i.webId, issuer: i.issuer, name: i.name }))));
  } catch {
    // Storage blocked or full: the list is a convenience, not a need.
  }
}

/** Puts this identity first. A field left out keeps what was known before. */
export function rememberIdentity(next: { webId: string; issuer?: string | null; name?: string | null }): void {
  const webId = text(next.webId);
  if (!webId) return;
  const list = listIdentities();
  const before = list.find((i) => i.webId === webId);
  const merged: Identity = {
    webId,
    issuer: text(next.issuer) ?? before?.issuer ?? "",
    name: text(next.name) ?? before?.name ?? null
  };
  save([merged, ...list.filter((i) => i.webId !== webId)]);
}

export function forgetIdentity(webId: string): void {
  save(listIdentities().filter((i) => i.webId !== webId));
}

export function forgetAllIdentities(): void {
  try {
    localStorage.removeItem(IDENTITIES_KEY);
  } catch {
    // nothing to forget
  }
}
