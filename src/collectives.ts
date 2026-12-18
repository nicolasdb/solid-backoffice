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
import { esc, renderError, toast } from "./ui/patterns";
import { bindButton, bindForm } from "./bind";
import { bindFinishMove, finishMoveStep, runSummary, type RunView } from "./admin";
import { bindSetup, renderSetupStep } from "./setup-view";
import { collectiveFromInput, pendingInvite, setInvite } from "./invite";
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

  bindForm(app, "#find-form", async (form) => {
    const address = collectiveFromInput((form.elements.namedItem("address") as HTMLInputElement).value);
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
  }, rerender);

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

function stepFindCollective(first: boolean): string {
  return `
    <section class="step is-quiet join-row">
      <h2 class="step-title">${first ? "Join a collective" : "Join another collective"}</h2>
      <form id="find-form" class="find-row">
        <div class="field">
          <label for="address">Its address, or the invitation link it sent you</label>
          <input id="address" name="address" type="url"
                 placeholder="https://…?collective=…" required />
        </div>
        <button type="submit" class="ghost">Look it up</button>
      </form>
      <p class="step-error error" role="alert" hidden></p>
    </section>`;
}

