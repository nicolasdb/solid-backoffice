/**
 * Addresses as people read them on screen. The signed-in pod's host is
 * dropped ("…/neil/profile/card#me"), so a long address is never cut at its
 * useful end; other hosts are kept. Copying a WebID in full belongs to the
 * people screen (slice D).
 */
export function trimAddress(address: string, podUrl: string): string {
  let url: URL;
  let pod: URL;
  try {
    url = new URL(address);
    pod = new URL(podUrl);
  } catch {
    return address;
  }
  if (url.origin !== pod.origin) return url.host + url.pathname + url.hash;
  if (url.pathname === "/") return url.host + "/";
  return "…" + url.pathname + url.hash;
}

/** Your pod, the way the places list names it: "…/amina/", or its host when it is the whole domain. */
export function podLabel(podUrl: string): string {
  return trimAddress(podUrl, podUrl);
}

/** Hosts that name the provider, not the pod: the pod is then the first folder. */
const PROVIDER_LABELS = new Set(["pod", "pods", "solid", "www"]);

/**
 * Whose pod a followed address is on, in one word, so two folders with the
 * same name tell apart in the side list: "openfab" for
 * openfab.pod.syntonie.be, "hyperscope_ndb" for pod.nicolasdb.eu/hyperscope_ndb/,
 * "your pod" for your own (solid-backoffice#82).
 */
export function podSource(address: string, podUrl: string): string {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return address;
  }
  if (address.startsWith(podUrl)) return "your pod";
  const labels = url.hostname.split(".");
  const first = url.pathname.split("/").filter(Boolean)[0];
  if (labels.length > 2 && !PROVIDER_LABELS.has(labels[0])) return labels[0];
  if (!first) return url.hostname;
  try {
    return decodeURIComponent(first);
  } catch {
    return first;
  }
}

/**
 * A person by name when nothing better is known: the pod's folder in
 * "…/nicolas_claude/profile/card#me", the document in
 * "…/nicolas/profile/claude#me", or the first part of the host when the pod
 * is the whole domain. The full WebID is for the people screen (slice D).
 */
export function webIdName(webId: string): string {
  let url: URL;
  try {
    url = new URL(webId);
  } catch {
    return webId;
  }
  const parts = url.pathname.split("/").filter(Boolean);
  const profile = parts.indexOf("profile");
  // An agent beside your card (`…/nicolas/profile/claude#me`, slice D) is
  // named by its document, not by the pod it lives on.
  const doc = parts[profile + 1];
  if (profile >= 0 && doc && doc !== "card") return decodeURIComponent(doc).replace(/\.[a-z]+$/i, "");
  if (profile > 0) return decodeURIComponent(parts[profile - 1]);
  if (profile === 0 || parts.length === 0) return url.hostname.split(".")[0];
  return decodeURIComponent(parts[parts.length - 1]).replace(/\.[a-z]+$/i, "");
}
