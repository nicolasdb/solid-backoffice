/**
 * The Collectives tab (tabs third pass, docs/layout-brief.md): the one you
 * run, the ones you belong to, and joining one. Opening one shows it inside
 * this tab (src/admin.ts for the one you run, src/member.ts for the others:
 * sharing and leaving are there). Your name, agent and inbox are on You
 * (src/you.ts).
 *
 * Every write here is on the signed-in user's own pod, except the join
 * request POSTed to a collective's inbox (pocpod0 BP-6, single writer).
 */
import { nameOf } from "./lib/files";
import { isValidWebId } from "./lib/acl";
import {
  buildJoin,
  loadCollective,
  profileEdits,
  sendToInbox,
  updateOwnProfile,
  type Collective,
  type MemberDeclaration,
} from "./lib/collective";
import { ensureInbox } from "./lib/newcomer";
import { announce } from "./ui/a11y";
import { esc, mountPending, renderError, toast } from "./ui/patterns";
import { ANY_VERSION, bindButton, bindForm } from "./bind";
import { bindFinishMove, finishMoveStep, runSummary, type RunView } from "./admin";
import { bindSetup, renderSetupStep } from "./setup-view";
import { pendingInvite, readFindInput, setInvite, type FindInput } from "./invite";
import { instance } from "./instance";
import { findCollectives, type Match } from "./lib/directory";
import { routeHref } from "./router";
import { answerLabel, answerPill, declared, INBOX_NOTE, stateLabel, statePill, step } from "./steps";
import { unseenIds } from "./news-view";
import type { News } from "./lib/news";
import type { CollectiveView, Loaded, ViewContext } from "./onboarding";

export function renderCollectivesView(data: Loaded, webId = ""): string {
  const { run, runError, halfMoved, profile, collectives, broken, other } = data;
  const joined = collectives.map((c, i) => [c, i] as const).filter(([c]) => declared(c.state));
  const notJoined = collectives.map((c, i) => [c, i] as const).filter(([c]) => !declared(c.state));

  return `
    <div class="collectives-head">
      <h1 data-view-title>Collectives</h1>
      <p class="meta">The ones you run and the ones you belong to. Belonging grants nothing on its own: you share each folder yourself.</p>
    </div>
    <div class="stack collectives-main">
      ${run ? runCard(run, webId) : ""}
      ${halfMoved ? finishMoveStep() : runError ? `<section class="step">${renderRunError(runError)}</section>` : ""}

      <h2 class="section-title">You belong to</h2>
      ${joined.length ? "" : `<p class="lead">No collective yet.</p>`}
      ${joined.length ? `<ul class="ccards">${joined.map(([c]) => collectiveCard(c, webId)).join("")}</ul>` : ""}

      ${notJoined.length ? `<h2 class="section-title">Not joined yet</h2>` : ""}
      ${notJoined.map(([c, i]) => joinStep(c, i, profile)).join("")}
      ${broken.map((b) => `<section class="step">${renderBroken(b)}</section>`).join("")}
      ${stepFindCollective(collectives.length === 0)}
      ${!run && !runError ? renderSetupStep() : ""}
      ${
        other.length
          ? `<p class="meta">Other memberships in your profile, not managed here:
             ${other.map((o) => `<code>${esc(o)}</code>`).join(", ")}</p>`
          : ""
      }
    </div>`;
}

/** What to say when the collective someone looks up is one they already have. */
export function alreadyJoined(found: Collective, data: Loaded): string | null {
  if (data.run?.collective.group === found.group) return `You run ${found.name}: it is in Collectives.`;
  const mine = data.collectives.find((c) => c.collective.group === found.group);
  if (!mine) return null;
  if (mine.state === "member") return `You already belong to ${found.name}.`;
  if (mine.state === "pending") return `You have already asked to join ${found.name}; the answer comes to your inbox.`;
  return null;
}

export function bindCollectives(app: HTMLElement, data: Loaded, ctx: ViewContext): void {
  const { webId, rerender } = ctx;
  const { profile, collectives, broken } = data;
  if (data.halfMoved) bindFinishMove(app, data.halfMoved.before, webId, rerender);

  bindFind(app, data, rerender);

  bindSetup(app, ctx);

  broken.forEach((entry) => {
    const id = `dismiss-broken-${encodeURIComponent(entry.address)}`;
    document.getElementById(id)?.addEventListener("click", () => {
      if (pendingInvite() === entry.address) setInvite(null);
      rerender();
    });
  });

  app.querySelectorAll<HTMLButtonElement>("[data-dismiss]").forEach((button) =>
    button.addEventListener("click", () => {
      if (pendingInvite() === button.dataset.dismiss) setInvite(null);
      rerender();
    })
  );

  collectives.forEach((view, i) => {
    const join = app.querySelector<HTMLButtonElement>(`#join-${i}`);
    if (!join) return;
    const { collective } = view;
    bindButton(join, async () => {
      // The inbox before anything: if it cannot be made, nothing is declared or sent.
      await ensureInbox(webId, ctx.podUrl);
      // Profile first: if the message then fails, the screen shows the
      // request as pending and offers to send it again. The other order
      // would leave the collective holding a request the profile denies.
      const written = await updateOwnProfile(webId, profileEdits.join(collective.group));
      // Already listed: declaring completes the handshake, and a request
      // would ask the collective for something it has already done.
      if (view.state !== "left") {
        await sendToInbox(collective.inbox, buildJoin(webId, collective.group, profile.name));
      }
      // The profile now carries the link; the invitation has done its job.
      setInvite(null);
      // Written to an extended profile your profile does not link yet: the
      // collective cannot see it until the two lines on You are added.
      if (written?.linkToAdd) {
        const msg = `Request sent to ${collective.name}. It sees your membership once your profile links your extended profile: You shows the two lines to add.`;
        toast(msg);
        announce(msg);
      } else {
        announce(`Request sent to ${collective.name}.`);
      }
    }, rerender);
  });
}

/* ── Collectives ───────────────────────────────────────────────────────── */

/** A collective as a card that opens it (canvas board 4): name, state, one line. */
function card(collective: Collective, pill: string, line: string, fresh = 0): string {
  const pills = fresh ? `<span class="ccard-pills"><span class="pill is-ok">${fresh} new</span>${pill}</span>` : pill;
  return `
    <li><a class="ccard" href="${routeHref({ name: "collective", address: collective.configUrl })}">
      <span class="ccard-head"><strong>${esc(collective.name)}</strong>${pills}</span>
      <span class="meta">${esc(line)}</span>
    </a></li>`;
}

/** How many items it collected that you have not seen (src/news-view.ts). */
function freshCount(news: News | null | undefined, webId: string, group: string): number {
  return webId ? unseenIds(news, webId, group).size : 0;
}

function runCard(run: RunView, webId: string): string {
  const waiting = run.requests.length;
  const pill = waiting
    ? `<span class="pill is-wait">${waiting} ${waiting === 1 ? "request" : "requests"}</span>`
    : `<span class="pill">You run it</span>`;
  return `
    <h2 class="section-title">You run</h2>
    <ul class="ccards">${card(run.collective, pill, runSummary(run), freshCount(run.news, webId, run.collective.group))}</ul>`;
}

function collectiveCard(view: CollectiveView, webId: string): string {
  const { collective, state, published, answer } = view;
  if (answer) return card(collective, answerPill(answer), answerLabel(answer, collective.name));
  const line =
    state === "member"
      ? published && view.folderUrl
        ? `You share ${nameOf(view.folderUrl)}`
        : collective.sharing
          ? "Your folder is not shared with it yet"
          : "Membership only: it collects no shared folders"
      : stateLabel(state, collective.name);
  return card(collective, statePill(state), line, state === "member" ? freshCount(view.news, webId, collective.group) : 0);
}

function joinStep(view: CollectiveView, i: number, profile: MemberDeclaration): string {
  const { collective, state } = view;
  const joinLabel = state === "left" ? "Confirm membership" : "Ask to join";
  return step(`Join ${collective.name}`, false, `
    <p class="lead">${esc(stateLabel(state, collective.name))}</p>
    ${profile.inbox ? "" : INBOX_NOTE}
    <p>
      <button id="join-${i}">${joinLabel}</button>
      <button class="ghost" data-dismiss="${esc(collective.configUrl)}">Not now</button>
    </p>`);
}

function renderRunError(reason: string): string {
  return renderError({
    title: "Your collective's description cannot be used",
    detail: reason,
    recovery:
      "This account has a collective.ttl (or config.ttl) at its pod root, so it runs a collective, " +
      "but it cannot be used as it is. Compare it with docs/reference/collective-files.md.",
    technical: reason,
  });
}

function renderBroken(entry: Loaded["broken"][number]): string {
  const closed = entry.status === 401 || entry.status === 403;
  return renderError({
    title: closed ? "This collective is not open to newcomers yet" : "This collective could not be found",
    detail: entry.reason,
    recovery: closed
      ? "Its description exists but only its members may read it. Whoever runs " +
        "the collective needs to make its config.ttl public. " +
        "Nothing on your side is wrong."
      : "Check the address with whoever gave it to you. The rest of this page is unaffected.",
    action: { label: "Forget this address", id: `dismiss-broken-${encodeURIComponent(entry.address)}` },
    technical: entry.address,
  });
}

/** Joining starts here: an address opens at once, a name shows what the directory knows to pick from. */
function bindFind(app: HTMLElement, data: Loaded, rerender: () => void): void {
  const form = app.querySelector<HTMLFormElement>("#find-form");
  if (!form) return;
  const input = form.elements.namedItem("address") as HTMLInputElement;
  const submit = form.querySelector<HTMLButtonElement>("button")!;
  const results = app.querySelector<HTMLElement>("#find-results")!;

  // One question at a time: while one runs, the text it is about cannot
  // change and no other button of this step answers.
  const alone = async (action: () => Promise<void>) => {
    const buttons = [submit, ...results.querySelectorAll("button")];
    const lock = (on: boolean) => {
      input.readOnly = on;
      buttons.forEach((b) => (b.disabled = on));
    };
    lock(true);
    try {
      await action();
    } catch (err) {
      lock(false);
      throw err;
    }
  };

  const open = async (address: string) => {
    if (!isValidWebId(address)) throw new Error("An invitation link or a collective's address starts with https:// and has no spaces.");
    // Load it now, so a wrong address fails here, next to the field.
    const found = await loadCollective(address);
    // One you already run or belong to: say so, instead of a silent re-render.
    const already = alreadyJoined(found, data);
    if (already) {
      toast(already);
      announce(already);
      form.reset();
      return;
    }
    setInvite(address);
  };

  // Results are about the text that was submitted: changed, they go.
  input.addEventListener("input", () => results.replaceChildren());

  let listed = false;
  bindForm(app, "#find-form", (form) => alone(async () => {
    listed = false;
    const { directory } = instance();
    const typed = readFindInput(input.value, directory);
    results.replaceChildren();
    if (typed.kind === "address") return open(typed.address);
    const stop = mountPending(results, "Looking it up…");
    let matches: Match[];
    try {
      matches = await lookUp(directory!, typed); // without a directory, everything is an address
    } catch (err) {
      results.replaceChildren();
      input.focus();
      throw err;
    } finally {
      stop();
    }
    listed = true;
    // Gone to another tab meanwhile: nothing to show, and no focus to take.
    if (!form.isConnected) return;
    results.innerHTML = renderMatches(matches);
    input.readOnly = false;
    submit.disabled = false;
    results.querySelectorAll<HTMLButtonElement>("[data-pick]").forEach((button) =>
      bindButton(button, () => alone(() => open(button.dataset.pick!)), rerender, ANY_VERSION)
    );
    results.querySelector<HTMLElement>("h3")!.focus();
  }), () => {
    if (!listed) rerender();
  }, ANY_VERSION);
}

/** The directory's matches, or an Error saying what to do when there is none. */
async function lookUp(directory: string, typed: Exclude<FindInput, { kind: "address" }>): Promise<Match[]> {
  const host = new URL(directory).host;
  if (typed.kind === "id") {
    // The directory also searches names: another collective is not the place this link shows.
    const matches = (await findCollectives(directory, typed.id)).filter((m) => m.id === typed.id);
    if (!matches.length) throw new Error(`The place this link shows on ${host} is not a collective you can ask to join there. If you know its people, paste the invitation link they send you.`);
    return matches;
  }
  if (typed.query.length < 2) throw new Error("Write at least two letters of its name, or paste its invitation link.");
  const matches = await findCollectives(directory, typed.query);
  if (!matches.length) throw new Error(`${host} knows no collective called “${typed.query}” that you can ask to join. Check the spelling, or paste the invitation link its people send you.`);
  return matches;
}

/** The host is shown because the name is only what the directory says: the address is who it is. */
function renderMatches(matches: Match[]): string {
  return `
    <h3 class="find-title" tabindex="-1">${matches.length === 1 ? "One collective found" : `${matches.length} collectives found`}</h3>
    <ul class="find-matches">${matches
      .map(
        (m) => `
      <li>
        <div class="find-match">
          <strong>${esc(m.name)}</strong>
          ${m.description ? `<span>${esc(m.description)}</span>` : ""}
          <span class="meta">${esc(new URL(m.address).host)}</span>
        </div>
        <button type="button" class="ghost" data-pick="${esc(m.address)}">Choose<span class="visually-hidden"> ${esc(m.name)}, ${esc(new URL(m.address).host)}</span></button>
      </li>`
      )
      .join("")}</ul>`;
}

/** Names are promised only where a directory answers them. */
function findField(directory: string | null): string {
  if (!directory) {
    return `
          <label for="address">Its address, or the invitation link it sent you</label>
          <input id="address" name="address" type="url"
                 placeholder="https://…?collective=…" required />`;
  }
  return `
          <label for="address">Its name, or the invitation link it sent you</label>
          <input id="address" name="address" type="text" autocapitalize="none" autocomplete="off" spellcheck="false"
                 aria-describedby="address-hint" required />`;
}

function stepFindCollective(first: boolean): string {
  const { directory } = instance();
  return `
    <section class="step is-quiet join-row">
      <h2 class="step-title">${first ? "Join a collective" : "Join another collective"}</h2>
      <form id="find-form" class="find-row">
        <div class="field">${findField(directory)}
        </div>
        <button type="submit" class="ghost">Look it up</button>
      </form>
      ${directory ? `<p class="hint" id="address-hint">A name is looked up on ${esc(new URL(directory).host)}. A link to its place on that map works too, and so does its address.</p>` : ""}
      <p class="step-error error" role="alert" hidden></p>
      <div id="find-results"></div>
    </section>`;
}

