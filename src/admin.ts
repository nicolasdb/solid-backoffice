/**
 * "You run": the collective's side of the handshake, for its own account
 * (slice B, journeys J3 and J5). Requests, members, and the messages this app
 * does not understand, all read from the pods on every render.
 *
 * The protocol, and the order of its writes, is in `lib/admin.ts`. This file
 * only decides what to show and which lib call a button makes.
 */
import { appLink, linkFace } from "./invite";
import {
  accept,
  acceptAhead,
  planAhead,
  grantMemberReads,
  inviteBase,
  readInboxNames,
  memberReadTargets,
  readInbox,
  readMembers,
  readPerson,
  readRoster,
  refuse,
  readersOf,
  removeMember,
  deleteMessage,
  grantIntegrator,
  IDEAS,
  integratorFolder,
  requestFlags,
  suggestNick,
  type InboxMessage,
  type MemberView,
  type DropCheck,
  dropNoteCheck,
  type Person,
} from "./lib/admin";
import { inviteEndpoint, sendInvite } from "./lib/invite-mail";
import { declaresMembership, loadCollective, type Collective } from "./lib/collective";
import { canMove, dropForwardingNote, finishMoveTail, leftovers, moveCollective, type MoveCheck } from "./lib/relayout";
import { tellMembers } from "./lib/follow-move";
import { finishSetUp, isSetUp, podAgents, setUpLine, type SetupProgress } from "./lib/setup";
import { sharingOnLine, turnOnSharing } from "./lib/sharing-setup";
import { offerAgents } from "./setup-view";
import { isValidWebId } from "./lib/acl";
import { describePodError } from "./lib/pod";
import { trimAddress, webIdName } from "./ui/address";
import { describeMessage } from "./lib/inbox-words";
import { routeHref } from "./router";
import { announce } from "./ui/a11y";
import { esc, toast } from "./ui/patterns";
import { bindButton, bindForm, run, stepProgress } from "./bind";
import { bindCopy, collectiveHead, copyable } from "./steps";

interface Request {
  message: InboxMessage;
  person: Person;
  flags: string[];
  /** Already on the roster: a previous accept stopped halfway. */
  listed: boolean;
  /** The nick the roster already holds for them, which never changes. */
  knownNick: string | null;
  /** What the form proposes: the known nick, else a free one. */
  nick: string;
  /** The nick their name gives, when another member already holds it. */
  nickTakenBy: string | null;
}

export interface RunView {
  collective: Collective;
  owner: string;
  requests: Request[];
  members: MemberView[];
  /** Messages that are neither a request nor a member's announcement. Kept visible. */
  others: InboxMessage[];
  /** The signed-in pod, so a message opens in Pods (#/p/…) instead of the browser. */
  podUrl?: string;
  /** What could not be read, per part of the screen. */
  inboxError: string | null;
  membersError: string | null;
  /** Found by its config.ttl: whether it can move to its own folder now (ADR 006 §10). */
  move?: MoveCheck | null;
  /** Moved, but what the layout before left is still at the pod root: offer to finish the move. */
  moveLeft?: string[];
  /** Moved and clear: whether the old address (the forwarding note) can go, or who still uses it. */
  dropNote?: DropCheck;
  /** Set up here but stopped before collective.ttl was made public: offer to finish. */
  unfinished?: boolean;
  /** The backoffice of the collective's own provider, for the invitation link; null: this app's address. */
  inviteBase?: string | null;
  /** The provider's invite-by-email endpoint, when it lists one and the cookie would reach it. */
  inviteEndpoint?: string | null;
  /** Names read for the other messages' actors and collectives (by WebID or IRI). */
  names?: Map<string, string>;
}

export { dropNoteCheck };
export async function loadRun(collective: Collective, owner: string, podUrl?: string): Promise<RunView> {
  // Everything starts at once; each read waits only for what names it: the
  // members' profiles for the roster, the requesters' for the inbox.
  let inboxError: string | null = null;
  const inbox = readInbox(collective).catch((err) => {
    inboxError = describePodError(err);
    return [] as InboxMessage[];
  });
  const joinsRead = inbox.then((messages) => {
    const joins = messages.filter((m) => m.type === "Join" && m.actor);
    return Promise.all(joins.map(async (message) => ({ message, person: await readPerson(message.actor!) })));
  });
  const roster = readRoster(collective);
  const moveCheck: Promise<MoveCheck | null> =
    collective.layout === "root" ? canMove(collective).catch((err) => ({ ok: false as const, reason: describePodError(err) })) : Promise.resolve(null);
  // Only for a moved collective; unknown counts as nothing left.
  const left = collective.movedFrom ? leftovers(collective).catch(() => [] as string[]) : Promise.resolve([] as string[]);
  // Cheap (the rules of one file); unknown counts as finished, never as a step to redo.
  const setUp = isSetUp(collective, owner).catch(() => true);
  const base = inviteBase(owner);
  const mailEndpoint = inviteEndpoint(owner);

  let members: MemberView[] = [];
  let nicks = new Map<string, string>();
  let membersError: string | null = null;
  const membersRead = Promise.all([readMembers(collective, owner, inbox, roster), roster]).then(
    ([m, r]) => {
      members = m;
      nicks = r.nicks;
    },
    (err) => {
      membersError = describePodError(err);
    }
  );
  const [messages, joins, , finished, move, moveLeft] = await Promise.all([inbox, joinsRead, membersRead, setUp, moveCheck, left]);
  const listed = new Set(members.map((m) => m.webId));

  // Held nicks, plus those proposed to earlier requests on this screen: two
  // people asking with the same name are not offered the same one.
  const taken = new Set(nicks.values());
  const requests = joins.map(({ message, person }) => {
    const knownNick = nicks.get(person.webId) ?? null;
    const plain = suggestNick(person);
    const nick = knownNick ?? suggestNick(person, taken);
    taken.add(nick);
    const holder = knownNick || nick === plain ? null : [...nicks].find(([, n]) => n === plain)?.[0] ?? null;
    return {
      message,
      person,
      flags: requestFlags(message, person, collective),
      listed: listed.has(person.webId),
      knownNick,
      nick,
      nickTakenBy: holder ? `"${plain}" is ${members.find((m) => m.webId === holder)?.profile?.name ?? holder}'s` : null,
    };
  });
  const others = messages.filter(
    (m) => !joins.some((j) => j.message === m) && !((m.type === "Announce" || m.type === "Undo") && m.actor && listed.has(m.actor))
  );
  // Only the other messages need more names, and only their distinct senders.
  const known = new Map<string, string>();
  for (const m of members) if (m.profile?.name) known.set(m.webId, m.profile.name);
  for (const r of requests) if (r.person.profile?.name) known.set(r.person.webId, r.person.profile.name);
  const [names, inviteBaseUrl, endpoint] = await Promise.all([readInboxNames(others, known), base, mailEndpoint]);
  return {
    collective, owner, requests, members, others, podUrl, inboxError, membersError, move, names, inviteBase: inviteBaseUrl, inviteEndpoint: endpoint,
    // One step at a time: finishing the set-up comes before finishing a move.
    ...(finished
      ? moveLeft.length
        ? { moveLeft }
        : collective.layout === "collective" && collective.movedFrom && !membersError
          ? { dropNote: dropNoteCheck(collective, owner, members) }
          : {}
      : { unfinished: true }),
  };
}

/* ── Rendering ─────────────────────────────────────────────────────────── */

function card(title: string, aside: string, body: string): string {
  return `
    <article class="step">
      <div class="step-head">
        <h3>${esc(title)}</h3>
        ${aside}
      </div>
      ${body}
      <p class="step-error error" role="alert" hidden></p>
    </article>`;
}

function check(ok: boolean, text: string): string {
  return `<li class="check"><span class="dot ${ok ? "is-done" : "is-todo"}" aria-hidden="true"></span>${text}</li>`;
}

/**
 * Agents are not a condition to accept, so no dot: a plain line. Accepting
 * also gives each agent their profile declares Read on the roster, so the
 * line says so before the owner clicks.
 */
function agentsLine(delegates: string[]): string {
  if (!delegates.length) return "No agent acts for them.";
  const list = delegates.map((d) => copyable(d, "WebID copied.", webIdName(d))).join(", ");
  return delegates.length === 1
    ? `Their agent reads the roster too once accepted: ${list}`
    : `Their agents read the roster too once accepted: ${list}`;
}

function renderRequest(request: Request, i: number, collective: Collective): string {
  const { message, person, flags, listed, knownNick, nick, nickTakenBy } = request;
  const profile = person.profile;
  const name = esc(collective.name);
  const facts = profile
    ? `<ul class="checks">
         ${check(declaresMembership(profile, collective),
           declaresMembership(profile, collective) ? `Profile says they belong to ${name}` : `Profile does not say they belong to ${name}`)}
         ${check(!!profile.inbox, profile.inbox ? "Has an inbox for the answer" : "No inbox: the answer cannot be sent; tell them another way")}
       </ul>
       <p class="meta">${agentsLine(profile.delegates)}</p>`
    : `<p class="meta">${esc(person.problem ?? "Their profile could not be read.")}</p>`;
  const sent = message.published ? `<span class="meta">${esc(new Date(message.published).toLocaleDateString())}</span>` : "";

  return card(profile?.name ? `${profile.name} asks to join` : "A request to join", sent, `
    <p class="meta"><code>${esc(person.webId)}</code></p>
    ${facts}
    ${flags.map((f) => `<p class="error">${esc(f)}</p>`).join("")}
    ${listed ? `<p class="meta">Already on the roster: an earlier acceptance stopped halfway. Accepting again finishes it.</p>` : ""}
    <form id="accept-${i}" class="stack">
      <label class="field">Short name, used in the collective's folders
        <input name="nick" type="text" autocomplete="off" value="${esc(nick)}"${knownNick ? " readonly" : ""}
               pattern="[a-z0-9][a-z0-9\\-]{0,39}" required>
      </label>
      ${knownNick ? `<p class="meta">Kept from before: a short name never changes once used.</p>` : ""}
      ${nickTakenBy ? `<p class="meta">${esc(nickTakenBy)} already: short names name folders, so each is used once. Change it if you like.</p>` : ""}
      <p class="actions">
        <button type="submit">Accept</button>
        <button type="button" class="ghost" id="refuse-${i}">Refuse</button>
      </p>
      <label class="field">Reason, if you refuse (optional, sent with the answer)
        <input name="reason" type="text" maxlength="300" autocomplete="off">
      </label>
    </form>
    <p class="meta">
      Accepting lists them in the roster and lets them read it: two separate
      writes. Both answers are sent to their inbox and the request is then deleted;
      a refusal carries your reason, when you give one.
    </p>`);
}

function stateText(member: MemberView, collective: Collective): string {
  switch (member.state) {
    case "member": return "Member: both sides agree.";
    case "left": return `Not joined: listed, but their profile does not say they belong to ${collective.name}. Someone invited by email shows this until they join.`;
    default: return "Their profile could not be read, so only the roster's side is known.";
  }
}

function statePill(member: MemberView): string {
  switch (member.state) {
    case "member": return `<span class="pill is-ok">Member</span>`;
    case "left": return `<span class="pill is-wait">Not joined</span>`;
    default: return `<span class="pill">Unknown</span>`;
  }
}

/** A WebID shortened to host and path, the way people recognise a pod. */
function shortWebId(webId: string): string {
  try {
    const url = new URL(webId);
    return url.host + url.pathname.replace(/profile\/card$/, "");
  } catch {
    return webId;
  }
}

/** A folder shortened to its path inside the member's pod. */
function shortFolder(folder: string, webId: string): string {
  try {
    const pod = new URL(webId);
    const url = new URL(folder);
    const root = pod.pathname.replace(/profile\/card$/, "");
    return url.host === pod.host && url.pathname.startsWith(root) ? url.pathname.slice(root.length) : folder;
  } catch {
    return folder;
  }
}

/**
 * What "Find a member" matches: name, short name, and the WebID's path. Not
 * the host: members often share a provider, and "nico" would then match
 * everyone on pod.nicolasdb.eu.
 */
function searchText(member: MemberView): string {
  let path = member.webId;
  try {
    path = new URL(member.webId).pathname;
  } catch {
    // Not a URL: search it whole.
  }
  return [member.profile?.name ?? "", member.nick ?? "", path].join(" ").toLowerCase();
}

function renderMember(member: MemberView, i: number, collective: Collective, owner: string): string {
  const name = member.profile?.name;
  return `
    <tr data-member data-search="${esc(searchText(member))}">
      <td data-label="Member">
        ${name ? `<strong>${esc(name)}</strong><br>` : ""}${copyable(member.webId, "WebID copied.", shortWebId(member.webId))}
      </td>
      <td data-label="Short name">${member.nick ? `<span class="label-mono">${esc(member.nick)}</span>` : "—"}</td>
      <td data-label="Both sides">
        ${statePill(member)}
        <span class="visually-hidden">${esc(stateText(member, collective))}</span>
        ${member.state === "member" ? "" : `<br><span class="meta">${esc(stateText(member, collective))}</span>`}
      </td>
      ${collective.sharing ? `<td data-label="Shares">
        ${member.announced.length ? member.announced.map((a) => `<code title="${esc(a)}">${esc(shortFolder(a, member.webId))}</code>`).join("<br>") : `<span class="meta">nothing announced</span>`}
      </td>` : ""}
      <td class="row-actions">
        ${
          !member.canReadRoster
            ? `<span class="meta">Cannot read the roster yet: accepting was not finished.</span>
               <button class="ghost small" data-grant="${i}">Let them read it</button>`
            : member.missing.length
              ? `<span class="meta">They or their agents cannot use ${member.missing.map((m) => `<code>${esc(m)}</code>`).join(", ")} yet.</span>
                 <button class="ghost small" data-grant="${i}">Let them read it</button>`
              : ""
        }
        ${member.webId === owner ? "" : `<button class="ghost small" data-remove="${i}">Remove</button>`}
      </td>
    </tr>`;
}

function renderOther(message: InboxMessage, i: number, view: RunView): string {
  const names = new Map<string, string>(view.names);
  for (const m of view.members) if (m.profile?.name) names.set(m.webId, m.profile.name);
  for (const r of view.requests) if (r.person.profile?.name) names.set(r.person.webId, r.person.profile.name);
  const podUrl = view.podUrl ?? view.collective.inbox;
  let what = describeMessage(message, names, podUrl);
  // Announce and Undo land here only from people not on the roster.
  if (message.type === "Announce" || message.type === "Undo") what += " (not on the roster)";
  // Inside the app, on the message file: the inbox is private, the raw URL is not readable in the browser.
  const href = view.podUrl && message.url.startsWith(view.podUrl)
    ? routeHref({ name: "places", path: message.url.slice(view.podUrl.length) })
    : message.url;
  return `
    <li>
      <a href="${esc(href)}">${esc(trimAddress(message.url, podUrl))}</a>
      <br><span class="meta">${esc(what)}</span>
      <button class="ghost small" data-delete="${i}">Delete</button>
    </li>`;
}

/** "2 members · 1 request", or what could not be read. */
export function runSummary(view: RunView): string {
  const { requests, members } = view;
  if (view.unfinished) return "Set-up not finished: open it to finish";
  return [
    view.membersError ? "members: could not be read" : `${members.length} ${members.length === 1 ? "member" : "members"}`,
    view.inboxError ? "inbox: could not be read" : `${requests.length} ${requests.length === 1 ? "request" : "requests"}`,
  ].join(" · ");
}

/** Whether the backoffice runs on this computer, where its links reach nobody else. */
function isLocal(): boolean {
  const { hostname } = window.location;
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

/** The link that opens a backoffice with the collective's invitation: the one its own provider names, else this one. */
export function invitationLink(collective: Collective, base?: string | null): string {
  return appLink("collective", collective.configUrl, base);
}

/** The invitation link as shown: the app's host, then the config's last two segments. */
export function invitationFace(link: string): string {
  return linkFace(link, "collective");
}

/**
 * A membership-only collective (no `sc:feature sc:Sharing` in its
 * config.ttl, solid-kit ADR 006 §7): no "Shares" column, and this line in
 * its place, saying what sharing would add and where it is switched on.
 */
function noSharingLine(collective: Collective): string {
  if (collective.layout === "collective") {
    return `<p class="meta">${esc(collective.name)} does not collect shared folders: accepting someone lets them read the members list, nothing else. "Turn on sharing", below, changes that.</p>`;
  }
  return `<p class="meta">${esc(collective.name)} does not collect shared folders: accepting someone lets them read the roster, nothing else. Sharing is switched on in the collective's description (<code>sc:feature sc:Sharing</code>, with the one <code>sc:agent</code> members would share with).</p>`;
}

/**
 * The collective's own screen (layout L2): requests beside members on a wide
 * screen, one above the other on a phone with chips to jump between them.
 * The chips are buttons, not `#` links: the address's fragment is the router's.
 */
export function renderRunView(view: RunView): string {
  const { collective, owner, requests, members, others } = view;
  const link = invitationLink(collective, view.inviteBase);
  const requestCount = view.inboxError ? "?" : String(requests.length);
  const memberCount = view.membersError ? "?" : String(members.length);

  const requestsBody = view.inboxError
    ? `<p class="error">${esc(view.inboxError)}</p>`
    : requests.length
      ? requests.map((r, i) => renderRequest(r, i, collective)).join("")
      : `<p class="meta">No request waiting. New ones arrive in the inbox and appear here.</p>`;

  const membersBody = view.membersError
    ? `<p class="error">${esc(view.membersError)}</p>`
    : members.length
      ? `<table class="members">
           <thead><tr>
             <th scope="col">Member</th><th scope="col">Short name</th><th scope="col">Both sides</th>
             ${collective.sharing ? `<th scope="col">Shares</th>` : ""}<th scope="col"><span class="visually-hidden">Actions</span></th>
           </tr></thead>
           <tbody>${members.map((m, i) => renderMember(m, i, collective, owner)).join("")}</tbody>
         </table>
         <p class="meta" id="find-none" hidden>No member matches.</p>
         ${collective.sharing
           ? `<p class="meta">"Shares" comes from each member's messages (shared, stopped): only their pod can confirm the folder is still shared.</p>`
           : noSharingLine(collective)}
         <p class="step-error error" role="alert" hidden></p>`
      : `<p class="lead">Nobody yet. Accepted requests appear here.</p>${collective.sharing ? "" : noSharingLine(collective)}`;

  return `
    ${collectiveHead(
      collective.name,
      requests.length ? `<span class="pill is-wait">${requests.length} ${requests.length === 1 ? "request" : "requests"}</span>` : "",
      `<p class="meta invite-line">Invitation link ${copyable(link, "Invitation link copied.", invitationFace(link))}</p>
       ${isLocal() ? `<p class="meta">This link points to your development server: it works only on this computer.</p>` : ""}`,
      "run-head"
    )}
    ${view.unfinished ? finishStep() : ""}
    ${view.inviteEndpoint ? inviteStep(collective) : ""}

    <nav class="jump" aria-label="Sections">
      <button type="button" class="chip" data-jump="run-requests">Requests <span>${requestCount}</span></button>
      <button type="button" class="chip" data-jump="run-members">Members <span>${memberCount}</span></button>
      <button type="button" class="chip" data-jump="run-others">Other <span>${others.length}</span></button>
    </nav>

    <div class="run-grid">
      <section class="run-requests stack" id="run-requests" aria-labelledby="run-requests-title" tabindex="-1">
        <h2 class="label-mono" id="run-requests-title">Requests · ${requestCount}</h2>
        ${requestsBody}
      </section>

      <section class="run-members stack step-host" id="run-members" aria-labelledby="run-members-title" tabindex="-1">
        <div class="run-members-head">
          <h2 class="label-mono" id="run-members-title">Members · ${memberCount}</h2>
          ${members.length > 1 ? `<label class="find"><span class="visually-hidden">Find a member</span>
            <input id="find-member" type="search" placeholder="Find a member" autocomplete="off"></label>` : ""}
        </div>
        ${membersBody}
      </section>

      <section class="run-others stack step-host" id="run-others" aria-labelledby="run-others-title" tabindex="-1">
        <h2 class="label-mono" id="run-others-title">Other messages · ${others.length}</h2>
        <p class="meta">Messages in the inbox that are not requests appear here, and stay until you delete them.</p>
        ${others.length ? `<ul class="plain-list">${others.map((m, i) => renderOther(m, i, view)).join("")}</ul>` : ""}
        <p class="step-error error" role="alert" hidden></p>
      </section>
    </div>
    ${view.move ? moveStep(view.move) : view.moveLeft?.length ? finishMoveTailStep(view.moveLeft, collective) : view.dropNote ? dropNoteStep(view.dropNote, collective) : ""}
    ${offersSharing(view) ? sharingStep(collective) : ""}`;
}

/* ── Invite by email (the provider lists it) ───────────────────────────── */

/** The quiet step beside the invitation link: an address, one button. */
function inviteStep(collective: Collective): string {
  return `
    <section class="step is-quiet" id="invite-step">
      <form id="invite-form" class="stack" novalidate>
        <h2 class="step-title">Invite by email</h2>
        <div class="find-row">
          <div class="field">
            <label for="invite-email">Their email address</label>
            <input id="invite-email" name="email" type="email" autocomplete="off" spellcheck="false" placeholder="name@example.org" required />
          </div>
          <button type="submit">Send the invitation</button>
        </div>
        <p class="hint">They get one mail with a link to choose a password, and an account and a pod made for them. ${esc(collective.name)} lists them as a member at once, under a short name made from the part before the @, which members can see. Joining stays their own press.</p>
      </form>
      <p class="step-error error" role="alert" hidden></p>
    </section>`;
}

/**
 * Everything foreseeable is checked before the mail goes (rules on the
 * folders, the roster), because an account cannot be made twice. Then the
 * server, then the owner's half of accepting. A failure after the server
 * said yes names who was invited, and how to finish it from the members list.
 */
async function inviteByEmail(view: RunView, email: string): Promise<string> {
  const { collective, owner } = view;
  const endpoint = view.inviteEndpoint;
  if (!endpoint) throw new Error("This provider does not offer invitations by email.");
  const address = email.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) throw new Error("That does not look like an email address.");
  const plan = await planAhead(collective, owner);
  const result = await sendInvite(endpoint, address, collective.configUrl);
  if (!result.ok) throw new Error(result.words);
  try {
    await acceptAhead(collective, owner, result.webId, address.split("@")[0], plan);
  } catch (err) {
    throw new Error(
      `${address} was invited (${result.webId}), but giving them access stopped: ${describePodError(err)} Reload this page: if they are in the members list, "Let them read it" on their row finishes it. If not, send them the invitation link.`
    );
  }
  return `Invitation sent to ${address}.`;
}

/* ── Turning sharing on (decided 5 Dec 2026) ───────────────────────────── */

/**
 * A membership-only collective in the collective/ layout, with no other step
 * waiting first (finishing the set-up or a move).
 */
export function offersSharing(view: RunView): boolean {
  const { collective } = view;
  return collective.layout === "collective" && !collective.sharing && !view.unfinished && !view.move && !view.moveLeft?.length;
}

/** The quiet step: why, which agent, what it gives; the button runs it. */
function sharingStep(collective: Collective): string {
  const named = collective.agent;
  return `
    <section class="step is-quiet" id="sharing-step">
      <details id="sharing-details">
        <summary class="step-title">Turn on sharing</summary>
        <form id="sharing-form" class="stack" novalidate>
          <p class="hint">Members put what they want to pool in one folder of their pod. The collective's agent reads it and builds the collective's shared memory, which members can then ask.</p>
          <div class="field">
            <label for="sharing-agent">The collective's agent</label>
            <input id="sharing-agent" name="agent" type="url" list="sharing-agent-options" placeholder="https://…/profile/…#me" autocomplete="off" spellcheck="false" required${named ? ` value="${esc(named)}" readonly` : ""} />
            <datalist id="sharing-agent-options"></datalist>
            <p class="hint" id="sharing-agent-hint">${
              named
                ? "collective.ttl already names this agent."
                : "One of your agents, or a WebID pasted from elsewhere. No agent yet? Create one on You, New agent."
            }</p>
          </div>
          <p class="meta">This agent will read every folder members share with ${esc(collective.name)}, and write in <code>collective/snapshots/</code>.</p>
          <p class="actions"><button type="submit">Turn on sharing</button></p>
          <p class="meta">Members you already accepted get "Let them read it" on their row in the list above.</p>
          <ol class="plain-list meta sharing-log" aria-live="polite" hidden></ol>
        </form>
      </details>
      <p class="step-error error" role="alert" hidden></p>
    </section>`;
}

function bindSharing(app: HTMLElement, collective: Collective, owner: string, rerender: () => void): void {
  const section = app.querySelector<HTMLElement>("#sharing-step");
  const form = section?.querySelector<HTMLFormElement>("#sharing-form");
  if (!section || !form) return;
  const field = form.querySelector<HTMLInputElement>("#sharing-agent")!;
  const submit = form.querySelector<HTMLButtonElement>("button[type=submit]")!;
  const errorLine = section.querySelector<HTMLElement>(".step-error")!;

  // The pod's agents, read once when the step is first opened.
  let found = false;
  section.querySelector<HTMLDetailsElement>("#sharing-details")!.addEventListener("toggle", (event) => {
    if (found || field.readOnly || !(event.currentTarget as HTMLDetailsElement).open) return;
    found = true;
    void podAgents(new URL("./", collective.configUrl).href).then((list) => offerAgents(form, list, "sharing"));
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const agent = field.value.trim();
    if (!isValidWebId(agent)) {
      errorLine.textContent = "The agent's WebID starts with https:// and has no spaces.";
      errorLine.hidden = false;
      return;
    }
    // The button is the one confirmation: it runs at once, a line per step.
    void run(submit, async () => {
      field.readOnly = true;
      const log = form.querySelector<HTMLOListElement>(".sharing-log")!;
      log.replaceChildren();
      log.hidden = false;
      try {
        await turnOnSharing(collective, owner, agent, (p) => {
          const item = document.createElement("li");
          item.textContent = p.changed ? p.step.label : `${p.step.label}: already there`;
          log.append(item);
        });
      } catch (err) {
        field.readOnly = !!collective.agent;
        throw err;
      }
      const line = sharingOnLine(collective.name);
      toast(line);
      announce(line);
    }, rerender);
  });
}

/* ── Moving to the new layout (ADR 006 §10) ─────────────────────────────── */

/** One quiet step on a collective found by its config.ttl; the button says no, with why, when it cannot move yet. */
function moveStep(check: MoveCheck): string {
  return `
    <section class="step is-quiet" id="move-step">
      <h2 class="step-title">Move to the new layout</h2>
      <p class="meta">Everything the collective keeps goes into one <code>collective/</code> folder, with English names, described by <code>collective.ttl</code> (solid-kit ADR 006 §10).</p>
      ${
        check.ok
          ? `<p id="move-ask"><button type="button" class="ghost" id="move-start">Move to the new layout</button></p>
             <div id="move-confirm" hidden>
               <p class="meta">The roster is copied to <code>collective/members.ttl</code> and each member can read it there. <code>config.ttl</code> then keeps one line saying where the collective moved, and the old roster and empty folders are deleted. Each member gets a message in their inbox to follow.</p>
               <p class="actions"><button type="button" id="move-now">Move now</button>
                 <button type="button" class="ghost" id="move-cancel">Not now</button></p>
             </div>`
          : `<p><button type="button" class="ghost" disabled>Move to the new layout</button></p>
             <p class="meta">${esc(check.reason)}</p>`
      }
      <ol class="plain-list meta move-log" aria-live="polite" hidden></ol>
      <div class="move-report"></div>
      <p class="step-error error" role="alert" hidden></p>
    </section>`;
}

/** The last of a move: the old address goes once every member's profile uses the new one. */
function dropNoteStep(check: DropCheck, collective: Collective): string {
  const name = esc(collective.name);
  return `
    <section class="step is-quiet" id="drop-note-step">
      <h2 class="step-title">Remove the old address</h2>
      <p class="meta"><code>config.ttl</code> now only says where ${name} moved. Once every member's profile uses the new address, it can go. An old invitation link with <code>config.ttl</code> stops working then.</p>
      ${
        check.ok
          ? `<p id="drop-ask"><button type="button" class="ghost" id="drop-start">Remove the old address</button></p>
             <div id="drop-confirm" hidden>
               <p class="meta">Every member uses the new address. <code>config.ttl</code> is deleted, and it cannot be put back by this screen.</p>
               <p class="actions"><button type="button" id="drop-now">Remove it</button>
                 <button type="button" class="ghost" id="drop-cancel">Not now</button></p>
             </div>`
          : `<p><button type="button" class="ghost" disabled>Remove the old address</button></p>
             <p class="meta">Still using the old address: ${check.waiting.map(esc).join(", ")}.</p>`
      }
      <p class="step-error error" role="alert" hidden></p>
    </section>`;
}

/** Shown when a move stopped before config.ttl became the forwarding note (`HalfMovedError`). */
export function finishMoveStep(): string {
  return `
    <section class="step" id="move-step">
      <h2 class="step-title">Finish the move</h2>
      <p class="meta">Your collective was moving to its own folder, and the move stopped before <code>config.ttl</code> said where it went. Finishing does only what is left, then tells your members.</p>
      <p><button type="button" id="move-now">Finish the move</button></p>
      <ol class="plain-list meta move-log" aria-live="polite" hidden></ol>
      <div class="move-report"></div>
      <p class="step-error error" role="alert" hidden></p>
    </section>`;
}

/** A moved collective whose layout before is still partly at the pod root (the move stopped after the note). */
function finishMoveTailStep(left: string[], collective: Collective): string {
  const pod = new URL("./", collective.configUrl).href;
  return `
    <section class="step is-quiet" id="move-step">
      <h2 class="step-title">Finish the move</h2>
      <p class="meta">${esc(collective.name)} moved to <code>collective/</code>, but the move stopped before clearing the old place:
        ${left.map((u) => `<code>${esc(u.startsWith(pod) ? u.slice(pod.length) : u)}</code>`).join(", ")}. Finishing deletes or moves them, then tells your members again.</p>
      <p><button type="button" class="ghost" id="move-now">Finish the move</button></p>
      <ol class="plain-list meta move-log" aria-live="polite" hidden></ol>
      <div class="move-report"></div>
      <p class="step-error error" role="alert" hidden></p>
    </section>`;
}

/**
 * The move, then `tellMembers`: progress lines while it runs, then who was
 * told and who has no inbox. The screen redraws only on "Done", so the
 * report stays readable.
 */
async function performMove(
  section: HTMLElement,
  doMove: (onProgress: (line: string) => void) => Promise<{ collective: Collective; kept: string[] }>,
  owner: string,
  rerender: () => void
): Promise<void> {
  const log = section.querySelector<HTMLOListElement>(".move-log")!;
  log.hidden = false;
  const line = (text: string) => {
    const item = document.createElement("li");
    item.textContent = text;
    log.append(item);
  };
  const { collective: moved, kept } = await doMove(line);
  line("Tell each member in their inbox");
  const report = await tellMembers(moved, owner);
  const list = (ids: string[]) => ids.map((id) => `<li><code>${esc(id)}</code></li>`).join("");
  const told = report.told.length;
  section.querySelector<HTMLElement>(".move-report")!.innerHTML = `
    <p class="lead">${esc(moved.name)} is in its own folder now. ${told} ${told === 1 ? "member was" : "members were"} told in their inbox.</p>
    ${report.noInbox.length ? `<p class="meta">No inbox, so tell them another way:</p><ul class="plain-list">${list(report.noInbox)}</ul>` : ""}
    ${report.failed.length ? `<p class="meta">Could not be told:</p><ul class="plain-list">${report.failed.map((f) => `<li><code>${esc(f.webId)}</code> <span class="meta">${esc(f.reason)}</span></li>`).join("")}</ul>` : ""}
    ${kept.length ? `<p class="meta">Left at the old place:</p><ul class="plain-list">${kept.map((k) => `<li>${esc(k)}</li>`).join("")}</ul>` : ""}
    <p><button type="button" id="move-done">Done</button></p>`;
  section.querySelector<HTMLButtonElement>("#move-done")!.addEventListener("click", rerender);
  announce(`${moved.name} moved. ${told} told.`);
}

/** Wires the move step, whichever of the two is on screen. `collective` is read only when the move starts. */
export function bindMove(
  app: HTMLElement,
  collective: () => Promise<Collective>,
  owner: string,
  rerender: () => void,
  how: typeof moveCollective = moveCollective
): void {
  const section = app.querySelector<HTMLElement>("#move-step");
  const now = section?.querySelector<HTMLButtonElement>("#move-now");
  if (!section || !now) return;
  const ask = section.querySelector<HTMLElement>("#move-ask");
  const confirm = section.querySelector<HTMLElement>("#move-confirm");
  section.querySelector<HTMLButtonElement>("#move-start")?.addEventListener("click", () => {
    ask!.hidden = true;
    confirm!.hidden = false;
    now.focus();
  });
  section.querySelector<HTMLButtonElement>("#move-cancel")?.addEventListener("click", () => {
    confirm!.hidden = true;
    ask!.hidden = false;
  });
  now.addEventListener("click", () => {
    section.querySelector<HTMLButtonElement>("#move-cancel")?.setAttribute("hidden", "");
    void run(now, async () => {
      const c = await collective();
      await performMove(section, (line) => how(c, owner, line), owner, rerender);
    }, () => {});
  });
}

/** "Finish the move": the move starts again from config.ttl, which still describes the collective. */
export function bindFinishMove(app: HTMLElement, before: string, owner: string, rerender: () => void): void {
  bindMove(app, () => loadCollective(before), owner, rerender);
}

/** One quiet step while the set-up stopped before collective.ttl was public. */
function finishStep(): string {
  return `
    <section class="step is-quiet">
      <h2 class="step-title">Finish setting up</h2>
      <p class="hint">The set-up stopped before its last step: only you can read the collective's description, so nobody can find it yet. Finishing writes only what is missing.</p>
      <p><button type="button" id="finish-setup">Finish setting up</button></p>
      <p class="step-error error" role="alert" hidden></p>
    </section>`;
}

/* ── Wiring ────────────────────────────────────────────────────────────── */

export function bindRun(app: HTMLElement, view: RunView, rerender: () => void): void {
  const { collective, owner } = view;

  bindCopy(app);
  if (view.move?.ok) bindMove(app, async () => collective, owner, rerender);
  else if (view.moveLeft?.length) bindMove(app, async () => collective, owner, rerender, finishMoveTail);

  const drop = app.querySelector<HTMLElement>("#drop-note-step");
  if (drop && view.dropNote?.ok) {
    const ask = drop.querySelector<HTMLElement>("#drop-ask")!;
    const confirm = drop.querySelector<HTMLElement>("#drop-confirm")!;
    const now = drop.querySelector<HTMLButtonElement>("#drop-now")!;
    drop.querySelector<HTMLButtonElement>("#drop-start")!.addEventListener("click", () => {
      ask.hidden = true;
      confirm.hidden = false;
      now.focus();
    });
    drop.querySelector<HTMLButtonElement>("#drop-cancel")!.addEventListener("click", () => {
      confirm.hidden = true;
      ask.hidden = false;
    });
    bindButton(now, async () => {
      await dropForwardingNote(collective);
      const line = `The old address of ${collective.name} is removed.`;
      toast(line);
      announce(line);
    }, rerender);
  }

  if (offersSharing(view)) bindSharing(app, collective, owner, rerender);

  bindForm(app, "#invite-form", async (form) => {
    const line = await inviteByEmail(view, (form.elements.namedItem("email") as HTMLInputElement).value);
    toast(line);
    announce(line);
  }, rerender);

  const finish = app.querySelector<HTMLButtonElement>("#finish-setup");
  if (finish) {
    bindButton(finish, async () => {
      const done: SetupProgress[] = [];
      await finishSetUp(collective, owner, (p) => done.push(p));
      const line = setUpLine(collective.name, done);
      toast(line);
      announce(line);
    }, rerender);
  }

  app.querySelectorAll<HTMLButtonElement>("[data-jump]").forEach((button) => {
    button.addEventListener("click", () => {
      const target = app.querySelector<HTMLElement>(`#${button.dataset.jump}`);
      target?.scrollIntoView({ behavior: "smooth", block: "start" });
      target?.focus({ preventScroll: true });
    });
  });

  // Filters the rows already on screen: nothing is read again.
  const find = app.querySelector<HTMLInputElement>("#find-member");
  find?.addEventListener("input", () => {
    const query = find.value.trim().toLowerCase();
    let shown = 0;
    app.querySelectorAll<HTMLElement>("[data-member]").forEach((row) => {
      const match = !query || row.dataset.search!.includes(query);
      row.hidden = !match;
      if (match) shown++;
    });
    app.querySelector<HTMLElement>("#find-none")!.hidden = shown > 0;
  });

  view.requests.forEach((request, i) => {
    const name = request.person.profile?.name ?? request.person.webId;
    bindForm(app, `#accept-${i}`, async (form) => {
      const nick = (form.elements.namedItem("nick") as HTMLInputElement).value.trim();
      const { answered, ideasSkipped } = await accept(collective, owner, request.message, request.person, nick);
      announce(`${name} is now a member.`);
      // One toast: a second would replace the first.
      const notes = [
        ...(ideasSkipped ? [`${name} cannot use the ideas folder: integrator/ has no access rules of its own.`] : []),
        ...(answered ? [] : [`${name} has no inbox: tell them another way.`]),
      ];
      if (notes.length) toast(notes.join(" "));
    }, rerender);

    const refuseButton = app.querySelector<HTMLButtonElement>(`#refuse-${i}`);
    if (refuseButton) {
      bindButton(refuseButton, async () => {
        const reason = (app.querySelector<HTMLFormElement>(`#accept-${i}`)?.elements.namedItem("reason") as HTMLInputElement | null)?.value;
        const { answered } = await refuse(collective, owner, request.message, request.person, reason);
        announce(`Request from ${name} refused.`);
        if (!answered) toast(`${name} has no inbox: tell them another way.`);
      }, rerender);
    }
  });

  app.querySelectorAll<HTMLButtonElement>("[data-grant]").forEach((button) => {
    const member = view.members[Number(button.dataset.grant)];
    const step = stepProgress(button, "Granting");
    bindButton(button, async () => {
      const targets = await memberReadTargets(collective, owner);
      const readers = readersOf(member);
      const total = targets.length * readers.length;
      button.textContent = `Granting… 0 of ${total}`;
      announce(`Granting read access: ${total} steps.`);
      await grantMemberReads(targets, owner, readers, (done) => step(done, total));
      // Only when they lack it: granting again would take back more than Read and Append given by hand.
      if (member.missing.includes(IDEAS)) await grantIntegrator(integratorFolder(collective), owner, member.webId);
      announce("Access granted.");
    }, rerender);
  });

  // Removing takes two clicks: the first one only asks.
  app.querySelectorAll<HTMLButtonElement>("[data-remove]").forEach((button) => {
    const member = view.members[Number(button.dataset.remove)];
    const name = member.profile?.name ?? member.webId;
    button.addEventListener("click", () => {
      if (!button.dataset.armed) {
        button.dataset.armed = "yes";
        button.textContent = `Yes, remove ${name}`;
        // Asked only now: a reason field on every row would be noise.
        const field = document.createElement("label");
        field.className = "field remove-reason";
        field.textContent = "Reason (optional, sent with the removal)";
        const input = document.createElement("input");
        Object.assign(input, { type: "text", name: "remove-reason", maxLength: 300, autocomplete: "off" });
        field.append(input);
        button.before(field);
        input.focus();
        return;
      }
      const reason = button.parentElement?.querySelector<HTMLInputElement>("input[name=remove-reason]")?.value;
      void run(button, async () => {
        await removeMember(collective, owner, member, reason);
        announce(`${name} is no longer a member. What was already collected stays.`);
      }, rerender);
    });
  });

  app.querySelectorAll<HTMLButtonElement>("[data-delete]").forEach((button) => {
    const message = view.others[Number(button.dataset.delete)];
    bindButton(button, async () => {
      // One DELETE, then the whole collective is read again from the pod to redraw: that read is the wait.
      button.textContent = "Deleting…";
      await deleteMessage(message.url);
      announce("Message deleted.");
    }, rerender);
  });
}
