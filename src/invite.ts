/**
 * What has to survive the sign-in round trip: the kit strips the query string
 * from the OIDC redirect, and a new account's name is typed before the
 * provider's page. Both live in sessionStorage for that one trip, and both are
 * conveniences: if storage is blocked, the person pastes the address or types
 * their name on the home screen, and nothing breaks.
 */
import { parseRoute, routeHref, type Route } from "./router";

/**
 * An invitation: a link to this backoffice carrying a collective's address,
 * `…/?collective=<address>`.
 * ":" and "/" are allowed as they are in a query (RFC 3986), so the address
 * stays readable; only what would break the link (&, #, +, ?, spaces) is
 * encoded. searchParams.get reads both forms back the same. `base` is
 * another backoffice's address (a collective's own provider's), else this one.
 */
export function appLink(address: string, base?: string | null): string {
  const url = new URL(base || window.location.href);
  url.search = "";
  url.hash = "";
  return `${url.href}?collective=${encodeURIComponent(address).replace(/%3A/gi, ":").replace(/%2F/gi, "/")}`;
}

/** A link as shown: the app's host, then the address's last two segments. */
export function linkFace(link: string): string {
  const url = new URL(link);
  const tail = new URL(url.searchParams.get("collective") ?? url.href).pathname.split("/").filter(Boolean).slice(-2).join("/");
  return `${url.host}/?collective=…/${tail}`;
}

/**
 * An invitation is a link: `…/?collective=<address>`; something shared, `…/?open=<address>`
 * (the app no longer gives any, but those already sent keep opening).
 * Call before anything else on startup.
 */
const INVITE_KEY = "solid-backoffice.invite";
const OPEN_KEY = "solid-backoffice.open";
const ROUTE_KEY = "solid-backoffice.route";

/**
 * A link to a collective (`#/c/<address>`) or to what it collected
 * (`#/c/<address>/new`, the one a Matrix notification posts) is kept for the
 * sign-in round trip, since the kit strips the fragment from the redirect.
 * Only these two: every other route is either the home or reachable in a click.
 * A later load without one (the redirect back) leaves the saved one alone.
 */
export function captureRoute(): void {
  const route = parseRoute(window.location.hash);
  if (route.name !== "collective" && route.name !== "news") return;
  try {
    sessionStorage.setItem(ROUTE_KEY, routeHref(route));
  } catch {
    /* storage blocked: see the header */
  }
}

/** The route saved before sign-in, removed as it is read. */
export function takeRoute(): Route | null {
  try {
    const hash = sessionStorage.getItem(ROUTE_KEY);
    sessionStorage.removeItem(ROUTE_KEY);
    const route = hash ? parseRoute(hash) : null;
    return route && route.name !== "home" ? route : null;
  } catch {
    return null;
  }
}

export function captureInvite(): void {
  const params = new URL(window.location.href).searchParams;
  const address = params.get("collective");
  if (address) setInvite(address);
  const open = params.get("open");
  if (open) setOpen(open);
  captureRoute();
}

/** What someone pastes to follow: an open link already sent (its `?open=` is the address) or the address itself. */
export function openFromInput(text: string): string {
  const trimmed = text.trim();
  try {
    return new URL(trimmed).searchParams.get("open") ?? trimmed;
  } catch {
    return trimmed;
  }
}

export function pendingOpen(): string | null {
  try {
    return sessionStorage.getItem(OPEN_KEY);
  } catch {
    return null;
  }
}

/** Set by "Sign in with another account": the sign-in page then says what to expect. Until the page is left. */
export const switching = { account: false };

/** Only an http(s) address is kept: anything else is no file to wait for. */
export function setOpen(address: string | null): void {
  try {
    if (address && /^https?:\/\//i.test(address) && URL.canParse(address)) sessionStorage.setItem(OPEN_KEY, address);
    else sessionStorage.removeItem(OPEN_KEY);
  } catch {
    /* storage blocked: see the header */
  }
}

/**
 * What someone pastes into "Join a collective": the invitation link (its
 * `?collective=` is the address, whichever backoffice served it) or the
 * collective's address itself.
 */
export function collectiveFromInput(text: string): string {
  const trimmed = text.trim();
  try {
    return new URL(trimmed).searchParams.get("collective") ?? trimmed;
  } catch {
    return trimmed;
  }
}

/** What the "Join a collective" field holds: an address to open, or something to ask the directory. */
export type FindInput =
  | { kind: "address"; address: string }
  | { kind: "name"; query: string }
  /** A place on the directory's map (`?space=`): only that very one will do. */
  | { kind: "id"; id: string };

/**
 * Sorts what someone typed. Without a directory everything is an address, as
 * `collectiveFromInput` reads it. With one, only its own `?space=` links and
 * words that are no address go to it: an invitation link, even a mistyped one,
 * is never sent there. A host followed by a path and no scheme
 * ("vulca.pod.example/collective.ttl") is an address missing its https://; a
 * dot alone is not enough ("Make.it" is a name).
 */
export function readFindInput(text: string, directory: string | null): FindInput {
  const trimmed = text.trim();
  if (!directory) return { kind: "address", address: collectiveFromInput(trimmed) };
  const bareHost = /^[\w-]+(\.[\w-]+)*\.[a-z][a-z0-9-]+(:\d+)?[/?]\S*$/i.test(trimmed);
  const typed = bareHost ? `https://${trimmed}` : trimmed;
  if (!/^https?:/i.test(typed) && !typed.includes("://")) return { kind: "name", query: typed };
  const address = collectiveFromInput(typed);
  if (address === typed) {
    try {
      const url = new URL(typed);
      const id = url.searchParams.get("space")?.trim();
      if (id && url.origin === new URL(directory).origin) return { kind: "id", id };
    } catch {
      /* not an address: the form says so */
    }
  }
  return { kind: "address", address };
}

export function pendingInvite(): string | null {
  try {
    return sessionStorage.getItem(INVITE_KEY);
  } catch {
    return null;
  }
}

export function setInvite(address: string | null): void {
  try {
    if (address) sessionStorage.setItem(INVITE_KEY, address);
    else sessionStorage.removeItem(INVITE_KEY);
  } catch {
    /* storage blocked: see the header */
  }
}

/**
 * A new account, written by the sign-up screen once the pod exists and read
 * back once, by the first home screen signed in as that WebID.
 */
const NEWCOMER_KEY = "solid-backoffice.newcomer";

export interface Newcomer {
  webId: string;
  name: string;
}

export function rememberNewcomer(newcomer: Newcomer): void {
  try {
    sessionStorage.setItem(NEWCOMER_KEY, JSON.stringify(newcomer));
  } catch {
    /* storage blocked: see the header */
  }
}

/** The newcomer record for this WebID, removed as it is read. Another WebID's is left alone. */
export function takeNewcomer(webId: string): Newcomer | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(NEWCOMER_KEY) ?? "null");
    if (value?.webId !== webId || typeof value.name !== "string") return null;
    sessionStorage.removeItem(NEWCOMER_KEY);
    return value;
  } catch {
    return null;
  }
}
