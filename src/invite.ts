/**
 * What has to survive the sign-in round trip: the kit strips the query string
 * from the OIDC redirect, and a new account's name is typed before the
 * provider's page. Both live in sessionStorage for that one trip, and both are
 * conveniences: if storage is blocked, the person pastes the address or types
 * their name on the home screen, and nothing breaks.
 */

/**
 * A link to this backoffice carrying one address: `…/?collective=<address>`
 * (an invitation) or `…/?open=<address>` (something shared with you).
 * ":" and "/" are allowed as they are in a query (RFC 3986), so the address
 * stays readable; only what would break the link (&, #, +, ?, spaces) is
 * encoded. searchParams.get reads both forms back the same. `base` is
 * another backoffice's address (a collective's own provider's), else this one.
 */
export function appLink(param: "collective" | "open", address: string, base?: string | null): string {
  const url = new URL(base || window.location.href);
  url.search = "";
  url.hash = "";
  return `${url.href}?${param}=${encodeURIComponent(address).replace(/%3A/gi, ":").replace(/%2F/gi, "/")}`;
}

/** A link as shown: the app's host, then the address's last two segments. */
export function linkFace(link: string, param: "collective" | "open"): string {
  const url = new URL(link);
  const tail = new URL(url.searchParams.get(param) ?? url.href).pathname.split("/").filter(Boolean).slice(-2).join("/");
  return `${url.host}/?${param}=…/${tail}`;
}

/**
 * An invitation is a link: `…/?collective=<address>`; something shared, `…/?open=<address>`.
 * Call before anything else on startup.
 */
const INVITE_KEY = "solid-backoffice.invite";
const OPEN_KEY = "solid-backoffice.open";
const SETUP_KEY = "solid-backoffice.setup";

export function captureInvite(): void {
  const params = new URL(window.location.href).searchParams;
  const address = params.get("collective");
  if (address) setInvite(address);
  const open = params.get("open");
  if (open) setOpen(open);
  captureSetup(params);
}

/**
 * A set-up link: `…/?setup=<pod root>&title=…&description=…`, sent by an app
 * that wants a collective set up on that pod (mom-home, for a network). It
 * opens the form on Collectives and fills it in; nothing is written until the
 * person presses the form's button. Anyone can write such a link: all three
 * are untrusted text.
 *
 * Which link wins: `?open=` decides where sign-in lands, once; then an
 * invitation or a set-up link lands on Collectives. Neither hides the other:
 * with both, Collectives shows the invitation as ever, and the form below it.
 */
export interface SetupLink {
  /** The pod the link is for, as `podRoot` writes it. */
  pod: string;
  title: string;
  description: string;
}

const TITLE_MAX = 200;
const DESCRIPTION_MAX = 2000;

/**
 * Taken out of the address at once, unlike the other two: a reload, or a
 * silent restore, would otherwise bring back a link already used. The last
 * link opened counts; one whose address is refused leaves none waiting.
 */
function captureSetup(params: URLSearchParams): void {
  const address = params.get("setup");
  if (address === null) return;
  const pod = podRoot(address);
  // By character, so a cut never splits an emoji.
  const text = (name: string, max: number) => [...(params.get(name) ?? "").trim()].slice(0, max).join("");
  setSetup(pod ? { pod, title: text("title", TITLE_MAX), description: text("description", DESCRIPTION_MAX) } : null);
  const url = new URL(window.location.href);
  for (const name of ["setup", "title", "description"]) url.searchParams.delete(name);
  history.replaceState(history.state, "", url.pathname + url.search + url.hash);
}

/**
 * A pod root in one spelling: host in lowercase, a slash at the end, no query,
 * fragment or user name. Null for anything but https, or http on this
 * computer (a development server).
 */
export function podRoot(address: string): string | null {
  let url: URL;
  try {
    url = new URL(address.trim());
  } catch {
    return null;
  }
  const local = /^(localhost|.+\.localhost|127\.0\.0\.1|\[::1\])$/.test(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) return null;
  return url.origin + url.pathname.replace(/\/?$/, "/");
}

/** Whether two addresses are the same pod root. */
export function samePod(a: string, b: string): boolean {
  const root = podRoot(a);
  return root !== null && root === podRoot(b);
}

/** The set-up link waiting: until it is used, put off ("Not now"), or its pod runs a collective. */
export function pendingSetup(): SetupLink | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(SETUP_KEY) ?? "null");
    if (typeof value?.pod !== "string" || typeof value.title !== "string" || typeof value.description !== "string") return null;
    return value;
  } catch {
    return null;
  }
}

export function setSetup(link: SetupLink | null): void {
  try {
    if (link) sessionStorage.setItem(SETUP_KEY, JSON.stringify(link));
    else sessionStorage.removeItem(SETUP_KEY);
  } catch {
    /* storage blocked: see the header */
  }
}

/** What someone pastes to follow: an open link (its `?open=` is the address) or the address itself. */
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

export function setOpen(address: string | null): void {
  try {
    if (address) sessionStorage.setItem(OPEN_KEY, address);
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
