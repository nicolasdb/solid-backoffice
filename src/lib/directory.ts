/**
 * Finding a collective by name: one question to the map an instance names in
 * `/instance.json` (`directory`), asked only when someone submits it. The
 * request carries the typed text and nothing about who asks: a plain fetch,
 * never `authFetch`. What comes back is someone else's data, so only entries
 * of the expected shape, with an https address, are kept.
 */
import { isValidWebId } from "./acl";

export interface Match {
  id: string;
  name: string;
  description: string | null;
  /** Its public description (`…/collective.ttl`), what an invitation link carries. */
  address: string;
}

/** The directory's own cap; a longer answer is cut here too. */
const MAX_MATCHES = 10;
const TIMEOUT_MS = 10_000;

/** Asks the directory. Every failure throws an Error whose message is ready to show. */
export async function findCollectives(directory: string, query: string, fetchFn: typeof fetch = fetch): Promise<Match[]> {
  const host = new URL(directory).host;
  const url = new URL("api/collectives", directory);
  url.searchParams.set("q", query);

  let status: number;
  let text: string;
  try {
    const res = await fetchFn(url.href, {
      credentials: "omit",
      referrerPolicy: "no-referrer",
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    status = res.status;
    text = await res.text();
  } catch {
    throw new Error(`${host} could not be reached, so names cannot be looked up now. Try again later, or paste the invitation link the collective sent you.`);
  }
  const matches = status === 200 ? parseMatches(text) : null;
  if (!matches) {
    throw new Error(`${host} gave an answer that cannot be used${status === 200 ? "" : ` (${status})`}. Try again later, or paste the invitation link the collective sent you.`);
  }
  return matches;
}

/** The usable entries; null when the answer is not a list of collectives, or none of its entries is usable. */
export function parseMatches(text: string): Match[] | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  const list = (raw as { collectives?: unknown } | null)?.collectives;
  if (!Array.isArray(list)) return null;
  const matches = list.map(parseMatch).filter((m) => m !== null);
  return list.length && !matches.length ? null : matches.slice(0, MAX_MATCHES);
}

function parseMatch(entry: unknown): Match | null {
  if (!entry || typeof entry !== "object") return null;
  const { id, name, description, collective } = entry as Record<string, unknown>;
  if (typeof id !== "string" || typeof name !== "string" || !name.trim()) return null;
  if (typeof collective !== "string" || !isPlainHttps(collective)) return null;
  const words = typeof description === "string" ? description.trim() : "";
  return { id, name: cut(name.trim(), 120), description: words ? cut(words, 240) : null, address: collective };
}

/** https, and no user name in it: `https://vulca.example@elsewhere.example/` reads as the wrong host. */
function isPlainHttps(value: string): boolean {
  if (!isValidWebId(value)) return false;
  const url = new URL(value);
  return url.protocol === "https:" && !url.username && !url.password;
}

function cut(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}
