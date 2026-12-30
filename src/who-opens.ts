/**
 * Who can open an item, said when its link is copied (src/places.ts), so the
 * person sending it knows before sending. It reads nothing: it puts words on
 * the draft the access panel loaded (`loadDraft`). A wrong "only you" or
 * "anyone" is worse than no answer, so whatever is not certain says so.
 */
import type { Draft } from "./access-panel";
import { AUTHENTICATED, checkRawAcl, FOAF_AGENT, parseAcl } from "./lib/acl";
import { nameOf } from "./lib/files";

export interface Answer {
  words: string;
  isPublic: boolean;
}

const CANNOT_TELL: Answer = { words: "This app cannot tell who can open this.", isPublic: false };
const NOT_CHECKED: Answer = { words: "Could not check who can open this.", isPublic: false };
/** Besides you: more than this many readers become a number. */
const NAMED = 3;

export function whoCanOpen(draft: Draft, webId: string, label: (webId: string) => string): Answer {
  const { access, turtle, from } = draft;
  // Rules that do not even name you with Control are not rules this app can
  // read (ACP, for one, parses as no rule at all): never "only you".
  if (access.unknown.length || !turtle || !checkRawAcl(turtle, from, access.aclUrl, webId).ownerKeepsControl) return CANNOT_TELL;
  // A class written as a person ("acl:agent foaf:Agent") lets nobody in.
  if (access.agents.some((a) => a.webId === FOAF_AGENT || a.webId === AUTHENTICATED)) return CANNOT_TELL;
  // The draft leaves your own modes out: "you" needs Read, Control is not enough.
  const rules = parseAcl(turtle, access.aclUrl, from, "");
  const all = from === draft.url ? rules : rules.inherits;
  if (![all.public, all.authenticated, all.agents.find((a) => a.webId === webId)?.modes].some((m) => m?.includes("read"))) return CANNOT_TELL;
  if (access.public.includes("read")) return { words: "Anyone with the link can open this.", isPublic: true };
  if (access.authenticated.includes("read")) return { words: "Anyone signed in can open this, with any account.", isPublic: false };
  const readers = access.agents.filter((a) => a.modes.includes("read") && /^https?:\/\//i.test(a.webId)).map((a) => label(a.webId));
  if (!readers.length) return { words: "Only you can open this.", isPublic: false };
  if (readers.length > NAMED) return { words: `Only you and ${readers.length} others can open this.`, isPublic: false };
  const last = readers.pop()!;
  return { words: `Only ${["you", ...readers].join(", ")} and ${last} can open this.`, isPublic: false };
}

/** The rules were not read: refused or not understood is "cannot tell"; no answer, or a failing server, "could not check". */
export function whyNot(err: unknown): Answer {
  const { status, name } = err as { status?: number; name?: string };
  return status === 403 || (status === undefined && name !== "TypeError" && name !== "TimeoutError") ? CANNOT_TELL : NOT_CHECKED;
}

/** `promise`, or a TimeoutError after `ms`. */
export function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Object.assign(new Error("No answer in time."), { name: "TimeoutError" })), ms);
    promise.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

/** What someone can paste in a mail or a chat. The app sends nothing. */
export function messageToSend(url: string, podUrl: string, sender: string, isPublic: boolean): string {
  const what = url === podUrl ? "a pod" : `the ${url.endsWith("/") ? "folder" : "file"} “${nameOf(url).replace(/\/$/, "")}”`;
  return [`${sender} shares ${what} with you:`, url, ...(isPublic ? [] : ["Sign in with the account it was shared with."])].join("\n");
}
