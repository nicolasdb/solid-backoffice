/**
 * "Who can access it" (slice C2): the permissions of one item, the same
 * panel for a folder and a file, in Pods' drawer. Only me / inherit from
 * parent / anyone with the link / named people, each named person "Can
 * read" or "Can edit" (docs/layout-brief.md, "Pods, the iceberg").
 *
 * The rules that matter here:
 *
 * - One WebID per grant, never a group (ADR 006 §2). A chip "fills in" one
 *   member's WebID; someone who leaves the collective keeps access until
 *   removed, and is flagged.
 * - Control is never granted from here. A grant the presets have no name for
 *   shows as "Custom" and is kept as it is; the technical rules change it (C6).
 * - What is on screen is a draft. Save writes it in one conditional write,
 *   refused if the rules changed after the panel read them (`setAccess`).
 * - "Inherit from parent" is an item without rules of its own. Choosing
 *   anything else starts from the rules it followed, and saving gives it its
 *   own; choosing Inherit on an item with its own removes them. Never on a
 *   pod root: nothing is above it.
 */
import {
  insideAfter,
  PRESETS,
  type AccessRules,
  type ResourceAccess,
  isValidWebId,
  presetOf,
  readAccess,
  removeOwnRules,
  setAccess,
  type AgentGrant,
  type Asked,
  type Mode,
} from "./lib/acl";
import { followedBy, nameOf, parentOf, type Effective } from "./lib/files";
import { withHttps } from "./lib/following";
import { trimAddress, webIdName } from "./ui/address";
import { readTurtle } from "./lib/read";
import { describePodError } from "./lib/pod";
import { esc } from "./ui/patterns";
import { change } from "./version";

export interface Group {
  name: string;
  /** Its agent, when it names one (a membership-only collective may not). */
  agent?: string;
  members: { webId: string; label: string }[];
  /** Once members: the roster keeps their short name, or their profile left. */
  left: { webId: string; label: string }[];
}

export type Visibility = "me" | "inherit" | "link" | "people";

export interface Draft {
  url: string;
  /** Rules of its own; false: it follows `from`. */
  own: boolean;
  from: string;
  /** What it follows, or would follow without rules of its own; null on the pod root. */
  parent: Effective | null;
  /** The rules that apply, as read: what is edited below never changes them. */
  access: ResourceAccess;
  /** The ETag of its own `.acl` as read; null when it has none. */
  basedOn: string | null;
  visibility: Visibility;
  agents: AgentGrant[];
  /** Kept as read: the panel has no word for them (an inbox's Append). */
  authenticated: Mode[];
  /** Why the panel cannot change these rules; null when it can. */
  locked: string | null;
  /** Its own rules as read, and the people whose access was set on screen since: what reaches inside a folder. */
  before: AccessRules;
  asked: Set<string>;
  /** The `.acl` that applies, as written, for "Show the technical rules". */
  turtle: string | null;
  aclUrl: string;
  dirty: boolean;
  error: string | null;
}

export interface AccessEnv {
  webId: string;
  podUrl: string;
  names: Map<string, string>;
  /** Each person's `acl:delegates`, from the profiles read for names: display only, the rules stay one per WebID. */
  delegates?: Map<string, string[]>;
  groups: Group[] | null;
}

/** Reads what applies to `url` into a draft: its own rules, or those it follows. */
export async function loadDraft(url: string, webId: string, podUrl: string): Promise<Draft> {
  const above = url !== podUrl ? parentOf(url) : null;
  // Both at once (ADR 007): what it has, and what it would follow.
  const [own, parent] = await Promise.all([
    readAccess(url, webId),
    above && above.startsWith(podUrl) ? followedBy(url, webId, podUrl) : Promise.resolve(null),
  ]);
  const access = own.inherited && parent ? parent.access : own;
  const from = own.inherited && parent ? parent.from : url;
  const turtleRes = own.inherited && from === url ? null : await readTurtle(access.aclUrl);
  const turtle = turtleRes?.ok ? await turtleRes.text() : null;

  const odd = access.public.filter((m) => m !== "read");
  const locked = access.unknown.length
    ? "These rules include something this app has no words for yet (a group, an app, another target). Change them in the technical rules, or on the server."
    : odd.length
      ? `Anyone may ${odd.join(" and ")} here, which this panel does not offer. Change it in the technical rules.`
      : null;
  const visibility: Visibility = own.inherited && parent
    ? "inherit"
    : access.public.includes("read") ? "link" : access.agents.length ? "people" : "me";

  return {
    url,
    own: !own.inherited,
    from,
    parent,
    access,
    basedOn: own.inherited ? null : own.etag,
    visibility,
    agents: access.agents.map((a) => ({ ...a, modes: [...a.modes] })),
    authenticated: [...access.authenticated],
    locked,
    before: own,
    asked: new Set(),
    turtle,
    aclUrl: own.aclUrl,
    dirty: false,
    error: null,
  };
}

/** What Save writes, from the draft. Only-me drops every named person. */
export function rulesOf(draft: Draft): { agents: AgentGrant[]; public: Mode[]; authenticated: Mode[] } {
  return {
    agents: draft.visibility === "me" ? [] : draft.agents,
    public: draft.visibility === "link" ? ["read"] : [],
    authenticated: draft.authenticated,
  };
}

/** The people the person set on screen: what they chose reaches inside too. */
function askedOf(draft: Draft): Asked {
  return { agents: draft.agents.filter((a) => draft.asked.has(a.webId)) };
}

/** Names a person on the draft, who can read. */
export function addPerson(draft: Draft, webId: string): void {
  draft.agents.push({ webId, modes: [...PRESETS.read] });
  draft.asked.add(webId);
  if (draft.visibility === "me") draft.visibility = "people";
}

/** Writes the draft: its rules, or none of its own when it follows the folder above. */
export async function saveDraft(draft: Draft, webId: string, podUrl: string): Promise<void> {
  if (draft.visibility !== "inherit") return void (await setAccess(draft.url, webId, rulesOf(draft), draft.basedOn, askedOf(draft)));
  if (!draft.own) return;
  const now = await followedBy(draft.url, webId, podUrl);
  if (!now?.access.ownerInside) throw new Error(`Following the folder above would leave you without access to ${nameOf(draft.url)}. Nothing was saved.`);
  await removeOwnRules(draft.url, draft.basedOn);
  draft.parent = now; // what it follows from here on
}

/** The rules Save leaves on the item, and on what is inside it. */
export function savedRules(draft: Draft): AccessRules["inherits"] & Pick<AccessRules, "inherits"> {
  if (draft.visibility === "inherit" && draft.parent) return draft.parent.access;
  const rules = rulesOf(draft);
  return { ...rules, inherits: insideAfter(draft.before, rules, askedOf(draft)) };
}

/** Who has something on the folder and not on what is inside: "anyone with the link (can read)"; empty when nobody. */
export function folderOnlyWords(here: AccessRules["inherits"], inside: AccessRules["inherits"], label: (webId: string) => string): string {
  const left = (modes: Mode[], reach: Mode[] = []) => modes.filter((m) => !reach.includes(m));
  const rows: [string, Mode[]][] = here.agents.map((a) => [label(a.webId), left(a.modes, inside.agents.find((b) => b.webId === a.webId)?.modes)]);
  rows.push(["anyone with the link", left(here.public, inside.public)], ["anyone signed in", left(here.authenticated, inside.authenticated)]);
  return rows.filter(([, modes]) => modes.length).map(([who, modes]) => `${who} (${presetWords(modes)})`).join(", ");
}

export function labelOf(webId: string, env: AccessEnv): string {
  if (env.names.has(webId)) return env.names.get(webId)!;
  for (const g of env.groups ?? []) {
    const found = [...g.members, ...g.left].find((m) => m.webId === webId && m.label !== webId);
    if (found) return found.label;
  }
  return webIdName(webId);
}

/** "Can read", "Can edit", or the modes as written. */
function presetWords(modes: Mode[]): string {
  const preset = presetOf(modes);
  return preset === "read" ? "can read" : preset === "edit" ? "can edit" : modes.join(", ");
}

/** Who can access it, in one sentence: "You, HyperScope's agent (can read) and Inès (can edit)." */
export function accessSentence(rules: Pick<AccessRules, "agents" | "public" | "authenticated">, label: (webId: string) => string): string {
  const parts = rules.agents.map((a) => `${label(a.webId)} (${presetWords(a.modes)})`);
  if (rules.public.includes("read")) parts.push("anyone with the link (can read)");
  if (rules.authenticated.includes("read")) parts.push("anyone signed in (can read)");
  const also = rules.public.includes("append") ? " Anyone can leave a message." : rules.authenticated.includes("append") ? " Anyone signed in can leave a message." : "";
  if (!parts.length) return "Only you." + also;
  const last = parts.pop()!;
  return `${["You", ...parts].join(", ")} and ${last}.` + also;
}

/** A granted person and the granted agents their profile declares (`acl:delegates`). An agent without its person stays on its own. */
export interface Row<G extends { webId: string }> {
  grant: G;
  agents: G[];
}

export function groupDelegates<G extends { webId: string }>(grants: G[], delegates?: Map<string, string[]>): Row<G>[] {
  const rows: Row<G>[] = [];
  const claimed = new Set<string>();
  for (const grant of grants) {
    if (claimed.has(grant.webId)) continue;
    const declared = delegates?.get(grant.webId) ?? [];
    const agents = grants.filter((o) => o !== grant && declared.includes(o.webId) && !claimed.has(o.webId) && !rows.some((r) => r.grant === o));
    agents.forEach((a) => claimed.add(a.webId));
    rows.push({ grant, agents });
  }
  return rows;
}

/** Who can access it, as chips: a name each, what they can do in the chip's title (and a green edge for can edit). */
export function accessChips(rules: Pick<AccessRules, "agents" | "public" | "authenticated">, label: (webId: string) => string, delegates?: Map<string, string[]>): string {
  const chip = (text: string, title: string, edit = false) =>
    `<li class="access-chip${edit ? " is-edit" : ""}" title="${esc(title)}">${esc(text)}<span class="visually-hidden"> (${esc(title.replace(/^.*? (can|may) /, "$1 "))})</span></li>`;
  const chips = [chip("You", "You can do everything")];
  for (const { grant: a, agents } of groupDelegates(rules.agents, delegates)) {
    const name = label(a.webId);
    chips.push(chip(agents.length ? name + "+" : name, `${name} ${presetWords(a.modes)}`, presetOf(a.modes) === "edit"));
  }
  if (rules.public.includes("read")) chips.push(chip("Anyone with the link", "Anyone with the link can read"));
  if (rules.authenticated.includes("read")) chips.push(chip("Anyone signed in", "Anyone signed in can read"));
  if (rules.public.includes("append")) chips.push(chip("Anyone: messages", "Anyone can leave a message"));
  else if (rules.authenticated.includes("append")) chips.push(chip("Signed in: messages", "Anyone signed in can leave a message"));
  return `<ul class="access-chips">${chips.join("")}</ul>`;
}

/** "My pod", or a folder's name. */
function placeName(url: string, podUrl: string): string {
  return url === podUrl ? "My pod" : nameOf(url);
}

function leftNote(webId: string, env: AccessEnv): string {
  const groups = (env.groups ?? []).filter((g) => g.left.some((m) => m.webId === webId) && !g.members.some((m) => m.webId === webId));
  return groups.map((g) => `Left ${g.name}. Still has access until removed.`).join(" ");
}

function initial(text: string): string {
  const letter = text.match(/[\p{L}\p{N}]/u);
  return letter ? letter[0].toUpperCase() : "?";
}

/** The rows left open, kept across redraws (webIds). */
const openPeople = new Set<string>();

function renderPerson(grant: AgentGrant, all: AgentGrant[], env: AccessEnv, locked: boolean, agents: AgentGrant[] = []): string {
  const i = all.indexOf(grant);
  const label = labelOf(grant.webId, env);
  const preset = presetOf(grant.modes);
  const left = leftNote(grant.webId, env);
  const custom = preset ? "" : `<option value="custom" selected>Custom: ${esc(grant.modes.join(", "))}</option>`;
  return `
    <li class="person">
      <span class="avatar" aria-hidden="true">${esc(initial(label))}</span>
      <span class="person-who">
        ${agents.length ? "" : `<span>${esc(label)}</span>`}
        ${agents.length ? `<details class="person-agents" data-agents="${esc(grant.webId)}"${openPeople.has(grant.webId) ? " open" : ""}><summary>${esc(label)}+</summary></details>` : ""}
        <span class="meta">${esc(trimAddress(grant.webId, env.podUrl))}</span>
        ${left ? `<span class="meta is-warn">${esc(left)}</span>` : ""}
      </span>
      <label class="visually-hidden" for="person-${i}">${esc(label)}'s access</label>
      <select id="person-${i}" data-person="${esc(grant.webId)}"${locked ? " disabled" : ""}>
        <option value="read"${preset === "read" ? " selected" : ""}>Can read</option>
        <option value="edit"${preset === "edit" ? " selected" : ""}>Can edit</option>
        ${custom}
      </select>
      ${locked ? "" : `<button class="ghost small" type="button" data-remove="${esc(grant.webId)}" aria-label="Remove ${esc(label)}">✕</button>`}
      ${agents.length ? `<ul class="people person-agent-list"${openPeople.has(grant.webId) ? "" : " hidden"}>${agents.map((a) => renderPerson(a, all, env, locked)).join("")}</ul>` : ""}
    </li>`;
}

function renderChips(draft: Draft, env: AccessEnv): string {
  if (!env.groups) return `<p class="meta">Reading your collectives' members…</p>`;
  const taken = new Set([env.webId, ...draft.agents.map((a) => a.webId)]);
  return env.groups
    .map((g) => {
      const agent = g.agent ? [{ webId: g.agent, label: env.names.get(g.agent) ?? `${g.name}'s agent` }] : [];
      const people = [...g.members, ...agent]
        .filter((m, i, all) => !taken.has(m.webId) && all.findIndex((o) => o.webId === m.webId) === i);
      if (!people.length) return "";
      return `
        <div class="chips">
          <span class="meta">Fill in from ${esc(g.name)}'s members:</span>
          ${people.map((m) => `<button class="chip" type="button" data-add="${esc(m.webId)}">${esc(labelOf(m.webId, env) === webIdName(m.webId) ? m.label : labelOf(m.webId, env))}</button>`).join("")}
        </div>`;
    })
    .join("");
}

export function renderAccess(draft: Draft | null, env: AccessEnv, loadError: string | null = null): string {
  if (loadError) return `<div class="panel-block" id="access"><p class="error">${esc(loadError)}</p></div>`;
  if (!draft) return `<div class="panel-block" id="access"><p class="meta">Reading its rules…</p></div>`;
  const locked = Boolean(draft.locked);
  const label = (webId: string) => labelOf(webId, env);
  const parentName = draft.parent ? placeName(draft.parent.from, env.podUrl) : "";
  const radio = (value: Visibility, text: string) =>
    `<label class="opt"><input type="radio" name="visibility" value="${value}"${draft.visibility === value ? " checked" : ""}${locked ? " disabled" : ""}> ${text}</label>`;
  const inherit = draft.visibility === "inherit";
  const showPeople = draft.visibility === "people" || draft.visibility === "link";
  const rules = rulesOf(draft);
  const folderOnly = draft.url.endsWith("/") ? folderOnlyWords(rules, savedRules(draft).inherits, label) : "";
  const kind = draft.url.endsWith("/") ? "folder" : "file";

  return `
    <form class="panel-block" id="access" novalidate>
      <fieldset class="access-visibility">
        <legend class="visually-hidden">Who can access it</legend>
        ${radio("me", "Only me")}
        ${draft.parent && (!draft.own || draft.parent.access.ownerInside) ? radio("inherit", `Inherit from parent <span class="meta">· ${esc(parentName)}</span>`) : ""}
        ${radio("link", "Anyone with the link")}
        ${radio("people", "Named people")}
      </fieldset>
      ${draft.locked ? `<p class="meta is-warn">${esc(draft.locked)}</p>` : ""}
      ${
        inherit && draft.parent
          ? `<div class="inherit-card">
               <p>Same as <strong>${esc(parentName)}</strong>: ${esc(accessSentence(draft.parent.access, label).replace(/^You/, "you").replace(/^Only you/, "only you"))}</p>
               <p class="meta">Change them there and everything inside follows. <button class="link-button" type="button" data-open-access="${esc(draft.parent.from)}">Open ${esc(parentName)}'s access</button></p>
             </div>
             ${draft.own ? `<p class="meta is-warn">Saving removes the rules of its own: it follows ${esc(parentName)} again.</p>` : ""}`
          : ""
      }
      ${!inherit && draft.authenticated.includes("append") ? `<p class="meta">Anyone signed in can also leave a message here; that stays as it is.</p>` : ""}
      ${!inherit && draft.authenticated.includes("read") ? `<p class="meta">Anyone signed in can read it too; that stays as it is.</p>` : ""}
      ${
        showPeople
          ? `<ul class="people">${groupDelegates(draft.agents, env.delegates).map((r) => renderPerson(r.grant, draft.agents, env, locked, r.agents)).join("")}</ul>
             ${draft.visibility === "link" && draft.agents.length ? `<p class="meta">Anyone can read it; these people have what their line says.</p>` : ""}`
          : ""
      }
      ${
        showPeople && !locked
          ? `<div class="field add-person">
               <label for="add-webid">Add a person by their WebID</label>
               <div class="add-row"><input id="add-webid" type="url" placeholder="https://…/profile/card#me" autocomplete="off"><button class="ghost small" type="button" id="add-person">Add</button></div>
             </div>
             ${renderChips(draft, env)}
             <p class="meta">This fills in one WebID; it does not share with the collective. Someone who leaves keeps access until you remove them, and new members get none.</p>`
          : ""
      }
      ${
        draft.visibility === "link" && !draft.access.public.includes("read")
          ? `<p class="meta is-warn">Once saved, anyone who has the address can open this ${kind}${kind === "folder" ? " and everything inside it, except what has rules of its own" : ""}, without signing in.</p>`
          : ""
      }
      ${!inherit && folderOnly ? `<p class="meta is-warn">On this folder only, not on what is inside: ${esc(folderOnly)}. Saving keeps it so. A person you add or change here gets the same access to what is inside.</p>` : ""}
      ${!inherit && !draft.own ? `<p class="meta">Saving gives this ${kind} rules of its own, starting from ${esc(parentName)}'s. It stops following ${esc(parentName)}: later changes there will not reach it.</p>` : ""}
      ${draft.error ? `<p class="error" role="alert">${esc(draft.error)}</p>` : ""}
      ${locked ? "" : `<div class="actions"><button type="submit" class="small" id="access-save"${draft.dirty ? "" : " disabled"}>Save</button><button type="button" class="ghost small" id="access-cancel"${draft.dirty ? "" : " disabled"}>Cancel</button></div>`}
    </form>`;
}

export interface AccessHooks {
  /** The draft changed: redraw the panel from it. */
  changed(): void;
  /** Saved or restored: read everything again. `written`: the rules on the pod changed. */
  saved(message: string, written?: boolean): void;
  /** Show another item's access (the parent it inherits from). */
  open(url: string): void;
}

/**
 * An address typed without its scheme: a host with a dot (a name, or an IPv4
 * address), maybe a port, then `/` or `#`. Anything else is left as typed, so
 * "John.Smith" or "mailto:…" is refused rather than turned into an address.
 */
const BARE_ADDRESS = /^(?:(?:[\p{L}\p{N}_-]+\.)+\p{L}[\p{L}\p{N}-]+|\d+(?:\.\d+){3})(?::\d+)?[/#]\S*$/u;

/** Wires the panel's controls to `draft`. */
export function bindAccess(root: HTMLElement, draft: Draft, env: AccessEnv, hooks: AccessHooks): void {
  const touch = () => {
    draft.dirty = true;
    draft.error = null;
    hooks.changed();
  };
  root.querySelectorAll<HTMLInputElement>('input[name="visibility"]').forEach((radio) =>
    radio.addEventListener("change", () => {
      draft.visibility = radio.value as Visibility;
      touch();
    })
  );
  root.querySelectorAll<HTMLDetailsElement>("details[data-agents]").forEach((details) =>
    details.addEventListener("toggle", () => {
      const id = details.dataset.agents!;
      if (details.open) openPeople.add(id);
      else openPeople.delete(id);
      details.closest("li")?.querySelector<HTMLElement>(":scope > .person-agent-list")?.toggleAttribute("hidden", !details.open);
    })
  );
  root.querySelectorAll<HTMLSelectElement>("select[data-person]").forEach((select) =>
    select.addEventListener("change", () => {
      const grant = draft.agents.find((a) => a.webId === select.dataset.person);
      if (grant && select.value !== "custom") {
        grant.modes = [...PRESETS[select.value as "read" | "edit"]];
        draft.asked.add(grant.webId);
      }
      touch();
    })
  );
  root.querySelectorAll<HTMLButtonElement>("[data-remove]").forEach((button) =>
    button.addEventListener("click", () => {
      draft.agents = draft.agents.filter((a) => a.webId !== button.dataset.remove);
      touch();
    })
  );
  const add = (webId: string) => {
    const typed = webId.trim();
    const value = BARE_ADDRESS.test(typed) ? withHttps(typed) : typed;
    if (!isValidWebId(value)) {
      draft.error = "That is not a WebID: it starts with https:// and usually ends with #me.";
    } else if (value === env.webId) {
      draft.error = "That is you: you always keep full access to your pod.";
    } else if (!draft.agents.some((a) => a.webId === value)) {
      addPerson(draft, value);
      draft.dirty = true;
      draft.error = null;
    }
    hooks.changed();
  };
  root.querySelector("#add-person")?.addEventListener("click", () => add(root.querySelector<HTMLInputElement>("#add-webid")!.value));
  root.querySelector<HTMLInputElement>("#add-webid")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      add((e.target as HTMLInputElement).value);
    }
  });
  root.querySelectorAll<HTMLButtonElement>("[data-add]").forEach((chip) => chip.addEventListener("click", () => add(chip.dataset.add!)));

  const form = root.querySelector<HTMLFormElement>("#access");
  form?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const save = root.querySelector<HTMLButtonElement>("#access-save")!;
    save.disabled = true;
    try {
      await change(() => saveDraft(draft, env.webId, env.podUrl));
      if (draft.visibility === "inherit") return hooks.saved(draft.own ? `${nameOf(draft.url)} follows ${placeName(draft.parent!.from, env.podUrl)} again.` : "", draft.own);
      hooks.saved(`Saved. ${nameOf(draft.url)}: who can access it is updated.`, true);
    } catch (err) {
      draft.error = describePodError(err);
      if ((err as { code?: string }).code === "conflict") hooks.saved(draft.error);
      else hooks.changed();
    }
  });
  root.querySelector("#access-cancel")?.addEventListener("click", () => hooks.saved(""));
  root.querySelectorAll<HTMLButtonElement>("[data-open-access]").forEach((button) =>
    button.addEventListener("click", () => hooks.open(button.dataset.openAccess!))
  );
}
