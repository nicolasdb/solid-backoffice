/**
 * A collective's tab, for someone who belongs to it or has asked to
 * (layout A, "a member's view" in docs/layout-brief.md): sharing first,
 * because it is what a member comes back for, then the membership itself with
 * a quiet Leave. Above sharing, when it collects shared folders: what it
 * collected lately (src/news-view.ts).
 *
 * Beside them (L4): the collective's members, from its roster, which a
 * member may read once accepted; and its agent, the one WebID the folder is
 * shared with. An unreadable roster is "not yet", never "refused".
 *
 * Sharing (slice G): you pick the folder; the collective's
 * `sc:suggestedFolder` is only the suggestion. Before sharing, the screen
 * answers the four questions (docs/explanation/four-questions.md). Order of
 * writes, pinned in src/onboarding.test.ts: the choice, the folder's grant,
 * then the announcement.
 *
 * A membership-only collective (no `sc:feature sc:Sharing`, solid-kit ADR
 * 006 §7) offers no sharing: the screen says so in words, with no button,
 * and shows no agent. A folder still shared from before stays shown, so it
 * can be stopped.
 */
import { routeHref } from "./router";
import { restoreRules, shareFolder, shareable, shareableFolders, stopPlan, stopSharingAs, type StopChoice, type StopPlan } from "./lib/sharing";
import { insideAfter, presetOf, type AccessRules } from "./lib/acl";
import { chooseFolder } from "./lib/shared-folders";
import { followMove } from "./lib/follow-move";
import { ensureInbox } from "./lib/newcomer";
import { describePodError } from "./lib/pod";
import { accessSentence, folderOnlyWords } from "./access-panel";
import { buildAnnounce, buildJoin, buildUndoAnnounce, profileEdits, sendToInbox, updateOwnProfile, type Collective } from "./lib/collective";
import { deleteMessage, readPerson, readRoster } from "./lib/admin";
import { announce } from "./ui/a11y";
import { esc, toast } from "./ui/patterns";
import { bindButton, run, stepProgress } from "./bind";
import { answerLabel, answerPill, bindCopy, collectiveHead, copyable, INBOX_NOTE, stateLabel, statePill } from "./steps";
import { trimAddress } from "./ui/address";
import { renderNewsSection, unseenIds } from "./news-view";
import { arriving, bindStillOpen, forgetStillOpen, lookInside, stillOpenBox } from "./still-open-view";
import { parentOf } from "./lib/files";
import type { CollectiveView, ViewContext } from "./onboarding";

export interface RosterMember {
  webId: string;
  nick: string | null;
  /** From their profile; null when it cannot be read. */
  name: string | null;
}

/**
 * The roster as this member reads it, with each member's name from their
 * profile. `null` when it cannot be read: before acceptance only members may
 * read it, so that is the normal case for someone who has just asked.
 */
export async function loadRoster(collective: Collective): Promise<RosterMember[] | null> {
  let entries;
  try {
    entries = (await readRoster(collective)).members;
  } catch {
    return null;
  }
  return Promise.all(
    entries.map(async (entry) => ({ ...entry, name: (await readPerson(entry.webId)).profile?.name ?? null }))
  );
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

function initial(text: string): string {
  const letter = text.match(/[\p{L}\p{N}]/u);
  return letter ? letter[0].toUpperCase() : "?";
}

function membersCard(collective: Collective, roster: RosterMember[] | null, webId: string, pending: boolean): string {
  const name = esc(collective.name);
  if (!roster) {
    return `
      <section class="step">
        <div class="step-head"><h2>Members</h2></div>
        <p class="meta">${
          pending
            ? `You can see who belongs once ${name} accepts you: only members can read its roster.`
            : `${name}'s roster cannot be read from here yet: accepting you may not be finished on its side.`
        }</p>
      </section>`;
  }
  return `
    <section class="step">
      <div class="step-head"><h2>Members</h2><span class="pill">${roster.length}</span></div>
      <ul class="roster">
        ${roster
          .map((m) => {
            const who = m.name ?? m.nick ?? shortWebId(m.webId);
            return `
          <li>
            <span class="avatar" aria-hidden="true">${esc(initial(who))}</span>
            <div>
              <strong>${esc(who)}${m.webId === webId ? ` <span class="meta">(you)</span>` : ""}</strong>
              ${copyable(m.webId, "WebID copied.", shortWebId(m.webId))}
            </div>
            ${m.nick ? `<span class="label-mono">${esc(m.nick)}</span>` : ""}
          </li>`;
          })
          .join("")}
      </ul>
      <p class="meta">From ${name}'s roster, which members can read.</p>
    </section>`;
}

function agentCard(agent: string): string {
  return `
    <section class="step is-quiet">
      <div class="step-head"><h2>Its agent</h2></div>
      <p class="meta"><code>${esc(agent)}</code></p>
      <p class="meta">Sharing lets it read your folder; it never writes on your pod. Whoever else could reach the folder (your own agent, say) keeps that access.</p>
    </section>`;
}

/** A folder of your pod as a path: `notes/hyperscope/`. */
function pathOf(folderUrl: string, podUrl: string): string {
  return folderUrl.startsWith(podUrl) ? folderUrl.slice(podUrl.length) : folderUrl;
}

/** Who, what, why, and what if not (docs/explanation/four-questions.md). */
function fourQuestions(name: string, shared: boolean): string {
  return `
    <dl class="four-questions">
      <div><dt>Who</dt><dd>${name}'s agent, shown on the right.</dd></div>
      <div><dt>What</dt><dd>${shared ? "This folder" : "The folder you pick"} and everything in it. It can read, never write.</dd></div>
      <div><dt>Why</dt><dd>It keeps a copy of each version, so the collective can draw on your work.</dd></div>
      <div><dt>If not</dt><dd>Nothing of yours reaches ${name}. Stopping later prevents new copies; it does not remove copies already made.</dd></div>
    </dl>`;
}

type Rules = Pick<AccessRules, "agents" | "public" | "authenticated">;

function can(modes: readonly string[]): string {
  const preset = presetOf([...modes] as AccessRules["public"]);
  return preset === "edit" ? "can edit" : preset === "read" ? "can read" : `may ${modes.join(", ")}`;
}

/** What changes from `before` to `after`, in words: who loses access, who gains it. */
export function changeWords(before: Rules, after: Rules, label: (webId: string) => string): string[] {
  const words: string[] = [];
  for (const b of before.agents) {
    const a = after.agents.find((x) => x.webId === b.webId);
    if (!a) words.push(`${label(b.webId)} loses access.`);
    else if (can(a.modes) !== can(b.modes)) words.push(`${label(b.webId)} ${can(a.modes)} instead.`);
  }
  for (const a of after.agents) if (!before.agents.some((b) => b.webId === a.webId)) words.push(`${label(a.webId)} ${can(a.modes)}.`);
  const has = (r: Rules, k: "public" | "authenticated") => r[k].includes("read");
  const who = { public: "Anyone with the link", authenticated: "Anyone signed in" } as const;
  for (const k of ["public", "authenticated"] as const) {
    if (has(before, k) && !has(after, k)) words.push(`${who[k]} loses access.`);
    if (!has(before, k) && has(after, k)) words.push(`${who[k]} can read.`);
  }
  return words;
}

const UNCHECKED = "The folder above could not be checked again after that: look at who can access this folder in Pods.";
const CHOICE_TITLE: Record<StopChoice, string> = {
  keep: "Keep everything else as it is",
  follow: "Follow the folder above again",
  only: "Only you and your agents",
};

/**
 * The question Stop sharing asks: what the folder's rules become. Each
 * choice says, in words, who can open the folder after it and what changes.
 */
export function renderStopPanel(plan: StopPlan, i: number, view: CollectiveView, ctx: { webId: string; podUrl: string; delegates: string[] }): string {
  const { collective, alsoSharedWith } = view;
  const name = esc(collective.name);
  const path = pathOf(plan.folderUrl, ctx.podUrl);
  const label = (id: string) => {
    if (id === collective.agent) return `${collective.name}'s agent`;
    const other = alsoSharedWith.find((c) => c.agent === id);
    if (other) return `${other.name}'s agent`;
    if (ctx.delegates.includes(id)) return ctx.delegates.length > 1 ? `your agent ${trimAddress(id, ctx.webId)}` : "your agent";
    return trimAddress(id, ctx.webId);
  };
  if (plan.through) {
    return `
      <p class="lead">${name} reads <code>${esc(path)}</code> through <code>${esc(pathOf(plan.through, ctx.podUrl) || "your pod")}</code>, the folder above: this folder has no rules of its own.</p>
      <p class="meta">Change who can open <code>${esc(pathOf(plan.through, ctx.podUrl) || "your pod")}</code> in Pods.</p>
      <p class="actions"><button type="button" class="ghost" data-stop-cancel>Cancel</button></p>`;
  }
  const keep = plan.options.find((o) => o.choice === "keep")!.rules;
  const options = plan.options
    .map((o, n) => {
      const folderOnly = o.choice === "follow" ? "" : folderOnlyWords(o.rules, plan.inside, label);
      const changes = o.choice === "keep" ? [] : changeWords(keep, o.rules, label);
      const named = (r: Rules, agent: string | undefined) => r.agents.some((a) => a.webId === agent && a.modes.includes("read"));
      const notes = [
        ...alsoSharedWith.filter((c) => named(keep, c.agent) && !named(o.rules, c.agent)).map((c) => `${esc(c.name)} loses access too.`),
        ...(named(o.rules, collective.agent) ? [`${name}'s agent is still named, by the folder above.`] : []),
        ...(o.rules.public.includes("read")
          ? [`It stays public: anyone with the link, ${name} included, can still ${o.choice === "follow" || plan.inside.public.includes("read") ? "read it" : "see the folder's list, not open what is inside"}. It is no longer shared with ${name}.`]
          : []),
        ...(folderOnly ? [`On the folder only, not on what is inside: ${esc(folderOnly)}.`] : []),
      ];
      const from = o.from ? ` (<code>${esc(pathOf(o.from, ctx.podUrl) || "your pod")}</code>)` : "";
      return `
        <label class="stop-option">
          <input type="radio" name="stop-${i}" value="${o.choice}"${n === 0 ? " checked" : ""} />
          <span>
            <strong>${CHOICE_TITLE[o.choice]}${from}</strong>
            <span class="meta">${esc(accessSentence(o.rules, label))}${changes.length ? ` ${esc(changes.join(" "))}` : ""}</span>
            ${notes.length ? `<span class="meta is-warn">${notes.join(" ")}</span>` : ""}
          </span>
        </label>`;
    })
    .join("");
  const no = plan.notFollowed;
  const why = no?.why === "you" ? "it would leave you without access." : "it would let in someone who cannot open everything here now. You can still choose it in Pods.";
  const notOffered = no
    ? `<p class="meta">Following the folder above again (<code>${esc(pathOf(no.from, ctx.podUrl) || "your pod")}</code>) is not offered: ${why}</p>`
    : "";
  const still = alsoSharedWith.length ? `<p class="meta">Still shared with ${alsoSharedWith.map((c) => esc(c.name)).join(" and ")}.</p>` : "";
  return `
    <form class="stack" id="stop-form-${i}">
      <fieldset class="stop-options">
        <legend>Stop sharing <code>${esc(path)}</code> with ${name}. After this, who can open the folder?</legend>
        ${options}
      </fieldset>
      ${notOffered}
      ${still}
      <p class="meta">Copies ${name} already made stay.</p>
      <p class="actions">
        <button type="button" class="ghost" data-stop-cancel>Cancel</button>
        <button type="submit" id="stop-go-${i}">Stop sharing</button>
      </p>
    </form>`;
}

/**
 * What sharing would do and why it is not offered: the collective's own
 * config.ttl does not switch it on. No button, since there is nothing to do.
 */
function noSharing(name: string): string {
  return `
    <section class="step is-quiet">
      <div class="step-head"><h2>Sharing</h2><span class="pill">Not offered</span></div>
      <p class="lead">${name} does not collect shared folders: belonging to it is all there is. Nothing of your pod is shared with it.</p>
      <p class="meta">A collective that collects them names, in its description, the one agent you would let read a folder you pick.</p>
    </section>`;
}

export function renderMemberView(view: CollectiveView, i: number, roster: RosterMember[] | null, webId: string, podUrl: string, hasInbox = true): string {
  const { collective, state, published, answer, folderUrl } = view;
  const name = esc(collective.name);
  const nick = roster?.find((m) => m.webId === webId)?.nick ?? null;
  const path = folderUrl ? pathOf(folderUrl, podUrl) : "";

  const option = folderUrl
    ? `<option value="${esc(folderUrl)}" selected>${esc(path)}${view.chosen ? "" : ` (suggested by ${name})`}</option>`
    : `<option value="" selected disabled>Pick one of your folders</option>`;
  const note = view.chosen
    ? "The folder you picked last time. Created if it does not exist yet."
    : folderUrl
      ? `${name} suggests this one; any folder of yours will do. Created if it does not exist yet.`
      : `${name} suggests none: any folder of yours will do.`;

  const body = published
    ? `
      <p class="lead">You share <code>${esc(path)}</code> with ${name}.</p>
      ${collective.sharing ? "" : `<p class="meta is-warn">${name} no longer collects shared folders, but its agent can read this one until you stop sharing it.</p>`}
      ${fourQuestions(name, true)}
      <p class="actions">
        <a class="button-ghost" href="${routeHref({ name: "places", path })}">Open folder</a>
        <button id="unpublish-${i}" class="ghost">Stop sharing</button>
      </p>
      <div class="stop-panel" id="stop-panel-${i}" hidden></div>`
    : `
      <p class="lead">Pick the folder you share with ${name}. Only that folder, nothing else of your pod.</p>
      <div class="field share-picker">
        <label for="folder-${i}">Folder</label>
        <select id="folder-${i}" name="folder" aria-describedby="folder-${i}-note">
          ${option}
        </select>
        <div class="field" id="new-folder-field-${i}" hidden>
          <label for="new-folder-${i}">Name of the new folder</label>
          <input id="new-folder-${i}" type="text" maxlength="80" autocomplete="off" spellcheck="false" placeholder="notes">
          <p class="hint">Made in your pod when you share it. Only you and your agents can open it until then.</p>
        </div>
        <p class="meta" id="folder-${i}-note">${note}</p>
      </div>
      ${fourQuestions(name, false)}
      <p class="actions"><button id="publish-${i}">Share this folder</button></p>`;

  const sharing =
    !published && !collective.sharing
      ? noSharing(name)
      : `
    <section class="step">
      <div class="step-head">
        <h2>Sharing</h2>
        ${published ? `<span class="pill is-ok">Shared</span>` : `<span class="pill">Not shared</span>`}
      </div>
      ${body}
      <p class="step-error error" role="alert" hidden></p>
      ${stillOpenBox(collective.configUrl)}
    </section>`;

  const membership = `
    <section class="step is-quiet">
      <div class="step-head"><h2>Your membership</h2></div>
      <p class="lead">${esc(answer ? answerLabel(answer, collective.name) : stateLabel(state, collective.name))}${
        state === "member" && nick ? ` Its roster lists you as <span class="label-mono">${esc(nick)}</span>.` : ""
      }</p>
      <p class="actions">
        ${collective.movedFrom && (state === "member" || state === "pending") ? `<button id="follow-${i}">Follow the move</button>` : ""}
        ${state === "pending" ? `<button id="resend-${i}" class="ghost">${answer ? "Ask again" : "Send the request again"}</button>` : ""}
        <button id="leave-${i}" class="ghost">${answer ? "Take it out of my profile" : `Leave ${name}`}</button>
      </p>
      ${state === "pending" && !hasInbox ? INBOX_NOTE : ""}
      ${collective.movedFrom && (state === "member" || state === "pending") ? `<p class="meta">${name} has a new address. Your profile still uses the old one.</p>` : ""}
      <p class="meta">
        Leaving takes the line out of your profile. What ${name} already
        collected stays with it.
      </p>
      <p class="step-error error" role="alert" hidden></p>
    </section>`;

  // What it collected lately, first: what a member comes back for (src/news-view.ts).
  const news = state === "member" ? renderNewsSection(view.news, collective.configUrl, unseenIds(view.news, webId, collective.group), String(i)) : "";

  return `
    ${collectiveHead(
      collective.name,
      answer ? answerPill(answer) : statePill(state),
      `<p class="meta">Its address: ${copyable(collective.configUrl, "Address copied.", trimAddress(collective.configUrl, webId))}</p>`
    )}
    <div class="member-grid">
      <div class="stack">${news}${sharing}${membership}</div>
      <aside class="stack">${membersCard(collective, roster, webId, state === "pending")}${
        collective.agent && (collective.sharing || published) ? agentCard(collective.agent) : ""
      }</aside>
    </div>`;
}

/** The picker's last option: asks a name, then shares (and so makes) that folder. */
const NEW_FOLDER = "__new__";

export function bindMember(app: HTMLElement, view: CollectiveView, i: number, ctx: ViewContext): void {
  const { webId, rerender, profile } = ctx;
  const { collective, folderUrl } = view;
  bindCopy(app);
  bindStillOpen((url) => {
    arriving.url = url;
    location.hash = routeHref({ name: "places", path: pathOf(parentOf(url)!, ctx.podUrl) });
  });

  const resend = app.querySelector<HTMLButtonElement>(`#resend-${i}`);
  if (resend) {
    bindButton(resend, async () => {
      await ensureInbox(webId, ctx.podUrl);
      // The old answer goes first: left in the inbox, it would still read as the answer.
      if (view.answer) await deleteMessage(view.answer.url);
      await sendToInbox(collective.inbox, buildJoin(webId, collective.group, profile.name));
      toast(`Request sent to ${collective.name} again.`);
    }, rerender);
  }

  const follow = app.querySelector<HTMLButtonElement>(`#follow-${i}`);
  if (follow && collective.movedFrom) {
    bindButton(follow, async () => {
      await followMove(webId, ctx.podUrl, collective.movedFrom!, collective.group);
      toast(`Your profile now follows ${collective.name} to its new address.`);
    }, rerender);
  }

  const leave = app.querySelector<HTMLButtonElement>(`#leave-${i}`);
  if (leave) {
    bindButton(leave, async () => {
      await updateOwnProfile(webId, profileEdits.leave(collective.group));
      if (view.answer) await deleteMessage(view.answer.url); // read, and acted on
      toast(`Your profile no longer says you belong to ${collective.name}.`, {
        undo: () => void updateOwnProfile(webId, profileEdits.join(collective.group)).then(rerender),
      });
    }, rerender);
  }

  const picker = app.querySelector<HTMLSelectElement>(`#folder-${i}`);
  if (picker) {
    // The folders come after the screen is drawn: the suggestion is there at once.
    // "New folder…" is the last option, there whether or not the list came.
    const newField = app.querySelector<HTMLElement>(`#new-folder-field-${i}`)!;
    const addNew = () => picker.append(new Option("New folder…", NEW_FOLDER));
    void shareableFolders(ctx.podUrl)
      .then((urls) => {
        for (const url of urls) {
          if (url === folderUrl) continue;
          picker.append(new Option(url.slice(ctx.podUrl.length), url));
        }
      })
      .catch(() => undefined) // the suggestion stays offered
      .then(addNew);
    picker.addEventListener("change", () => {
      newField.hidden = picker.value !== NEW_FOLDER;
      // What was refused was about the folder picked before.
      const refused = picker.closest(".step")?.querySelector<HTMLElement>(".step-error");
      if (refused) refused.hidden = true;
      if (!newField.hidden) newField.querySelector("input")?.focus();
    });
  }

  const share = async (folder: string, onStep: (done: number, total: number) => void) => {
    if (!collective.sharing) throw new Error(`${collective.name} does not collect shared folders.`);
    // The choice first (readable by you and your agents only), so your agents
    // know where to write; then the grant, then the announcement.
    // Steps: the choice, the folder's own writes (shareFolder counts them), the announcement.
    await chooseFolder(ctx.podUrl, webId, collective.group, folder, profile.delegates);
    let total = 0;
    await shareFolder(folder, webId, ctx.podUrl, collective.agent, profile.delegates, (d, t) => {
      total = t + 2;
      onStep(d + 1, total);
    });
    await sendToInbox(collective.inbox, buildAnnounce(webId, folder, collective.group));
    onStep(total, total);
  };

  const publish = app.querySelector<HTMLButtonElement>(`#publish-${i}`);
  if (publish) {
    bindButton(publish, async () => {
      // The grant IS the consent (ADR 006 §1.1): per-WebID, on the member's
      // own pod, revocable here. Never a group.
      let folder = picker?.value || folderUrl;
      if (folder === NEW_FOLDER) {
        // shareFolder makes it, with rules of its own: you and your agents only.
        const name = app.querySelector<HTMLInputElement>(`#new-folder-${i}`)!.value.trim();
        if (!name || /[\\/#?]/.test(name) || name === "." || name === "..") throw new Error("Give the new folder a name without slashes.");
        folder = `${ctx.podUrl}${encodeURIComponent(name)}/`;
        if (!shareable(folder, ctx.podUrl)) throw new Error(`${name}/ is kept for how your pod works: pick another name.`);
      }
      if (!folder) throw new Error("Pick a folder first.");
      await share(folder, stepProgress(publish, "Sharing"));
      announce(`Your folder is shared with ${collective.name}.`);
    }, rerender);
  }

  // Stopping asks first what the folder's rules become (renderStopPanel).
  const unpublish = app.querySelector<HTMLButtonElement>(`#unpublish-${i}`);
  const panel = app.querySelector<HTMLElement>(`#stop-panel-${i}`);
  // Shown only while shared, which needs both: the folder and the agent it is shared with.
  const agent = collective.agent;
  if (unpublish && panel && folderUrl && agent) {
    const actions = unpublish.closest<HTMLElement>(".actions");
    const close = () => {
      panel.hidden = true;
      panel.innerHTML = "";
      if (actions) actions.hidden = false;
      unpublish.focus();
    };
    bindButton(unpublish, async () => {
      const plan = await stopPlan(folderUrl, webId, ctx.podUrl, agent, profile.delegates);
      panel.innerHTML = renderStopPanel(plan, i, view, { webId, podUrl: ctx.podUrl, delegates: profile.delegates });
      panel.hidden = false;
      if (actions) actions.hidden = true;
      panel.querySelectorAll<HTMLButtonElement>("[data-stop-cancel]").forEach((b) => b.addEventListener("click", close));
      panel.querySelector<HTMLInputElement>("input[type=radio]")?.focus();
      const form = panel.querySelector<HTMLFormElement>(`#stop-form-${i}`);
      form?.addEventListener("submit", (event) => {
        event.preventDefault();
        const choice = (new FormData(form).get(`stop-${i}`) as StopChoice | null) ?? "keep";
        let stopped: StopChoice | null = null;
        let shown: unknown;
        void run(form.querySelector<HTMLButtonElement>(`#stop-go-${i}`)!, async () => {
          // Revoke, then tell: the collective's "Shares" is read from these messages.
          // The rules, then forget the folder (your agents stop writing
          // there for this collective), then tell.
          const step = stepProgress(form.querySelector<HTMLButtonElement>(`#stop-go-${i}`)!, "Stopping");
          step(0, 3);
          const left = await stopSharingAs(plan, webId, choice);
          stopped = choice;
          step(1, 3);
          await chooseFolder(ctx.podUrl, webId, collective.group, null, profile.delegates);
          step(2, 3);
          await sendToInbox(collective.inbox, buildUndoAnnounce(webId, folderUrl, collective.group));
          step(3, 3);
          toast(`The folder is no longer shared with ${collective.name}. Copies it already made stay.${plan.unchecked ? ` ${UNCHECKED}` : ""}`, {
            undo: () =>
              void restoreRules(plan, webId, left)
                .then(forgetStillOpen)
                // No readers named: your agents still allowed there read it, one removed since does not come back.
                .then(() => chooseFolder(ctx.podUrl, webId, collective.group, folderUrl, []))
                .then(() => sendToInbox(collective.inbox, buildAnnounce(webId, folderUrl, collective.group)))
                .then(rerender)
                .then(() => plan.unchecked && toast(`The folder is shared with ${collective.name} again. ${UNCHECKED}`))
                .catch((err) => toast(`Undo did not finish. ${describePodError(err)}`)),
          });
        }, () => (shown = rerender())).then(async () => {
          // The rules may be saved and what follows refused: look all the same.
          if (!stopped || !plan.own) return;
          await shown;
          const names = new Map([collective, ...view.alsoSharedWith].flatMap((c) => (c.agent ? [[c.agent, `${c.name}'s agent`] as const] : [])));
          const before = { ...plan.now, inherits: plan.inside, unclear: stopped === "follow" && plan.unknown };
          const rules = plan.options.find((o) => o.choice === stopped)!.rules;
          const saved = { ...rules, inherits: stopped === "follow" ? rules : insideAfter(before, rules) };
          await lookInside({ url: folderUrl, before, saved }, collective.configUrl, { webId, podUrl: ctx.podUrl, names });
        });
      });
    }, () => {
      unpublish.disabled = false; // nothing redraws here: the panel opened instead
    });
  }
}
