/**
 * "Set up a collective on this pod" (step 1 of docs/slices.md, 4 Dec 2026):
 * a quiet step on Collectives, shown only to an account that runs none. The
 * form opens inline; on submit each write is listed as it is done, then the
 * screen is drawn again from the pod and the run card takes its place.
 * The writes and their order are src/lib/setup.ts's.
 *
 * A set-up link (`?setup=`, src/invite.ts) opens the form filled in, only on
 * the pod it names; on another pod a notice says which account to switch to.
 */
import { podAgents, setUpCollective, setUpLine, slugProblem, type PodAgent, type SetupChoices, type SetupProgress } from "./lib/setup";
import { announce } from "./ui/a11y";
import { esc, toast } from "./ui/patterns";
import { isValidWebId } from "./lib/acl";
import { slugify } from "./lib/pod";
import { bindForm } from "./bind";
import { pendingSetup, samePod, setSetup, type SetupLink } from "./invite";
import type { ViewContext } from "./onboarding";

/** Where focus goes when a set-up link decides the screen: the form's title, or the notice's. */
export const SETUP_FOCUS = "[data-setup-focus]";

/** The set-up link waiting, when it is for this pod. */
function linkFor(podUrl: string): SetupLink | null {
  const link = pendingSetup();
  return link && samePod(link.pod, podUrl) ? link : null;
}

/** On another pod than the link's: which is which, and what to do. Nothing from the link is filled in. */
export function renderSetupElsewhere(podUrl: string): string {
  const link = pendingSetup();
  if (!link || samePod(link.pod, podUrl)) return "";
  return `
    <section class="step notice">
      <div class="step-head"><h2 tabindex="-1" data-setup-focus>This link sets up a collective on another pod</h2></div>
      <p>It is for <code>${esc(link.pod)}</code>. You are signed in to <code>${esc(podUrl)}</code>, so nothing is filled in here.</p>
      <p>Switch to that pod's account in the account menu, under your avatar at the top: the form opens there, filled in.</p>
      <div class="actions"><button type="button" class="ghost small" data-setup-forget>Not now</button></div>
    </section>`;
}

/** `podUrl` is the pod signed in to: a set-up link for it opens the form. Its values are filled in by `bindSetup`. */
export function renderSetupStep(podUrl: string): string {
  const linked = linkFor(podUrl) !== null;
  return `
    <section class="step is-quiet setup-step">
      <details id="setup-details"${linked ? " open" : ""}>
        <summary class="step-title"${linked ? " data-setup-focus" : ""}>Set up a collective on this pod</summary>
        <form id="setup-form" class="stack">
          <p class="hint">This pod becomes the collective's home: its description, its inbox and its members list live at the root of this pod.</p>
          ${linked ? `<p class="hint">Filled in from the link you opened. Check it: nothing is written until you press the button.</p>` : ""}
          <div class="field">
            <label for="setup-title">Title</label>
            <input id="setup-title" name="title" required />
          </div>
          <div class="field">
            <label for="setup-slug">Short name</label>
            <input id="setup-slug" name="slug" required pattern="[a-z0-9]+(-[a-z0-9]+)*" maxlength="40" autocomplete="off" spellcheck="false" />
            <p class="hint">Lowercase letters, digits and hyphens. It is part of the collective's address and cannot be changed later.</p>
          </div>
          <div class="field">
            <label for="setup-slogan">Slogan (optional)</label>
            <input id="setup-slogan" name="slogan" />
          </div>
          <div class="field">
            <label for="setup-description">Description (optional)</label>
            <textarea id="setup-description" name="description" rows="3"></textarea>
          </div>
          <label class="opt opt-top"><input type="checkbox" name="sharing" id="setup-sharing" value="on" /><span>Members share a folder with the collective's agent<br /><span class="meta">Off: membership only. On: an agent reads what members share.</span></span></label>
          <div id="setup-agents" class="stack" hidden>
            <div class="field">
              <label for="setup-agent">The agent's WebID</label>
              <input id="setup-agent" name="agent" type="url" list="setup-agent-options" placeholder="https://…/profile/…#me" autocomplete="off" spellcheck="false" />
              <datalist id="setup-agent-options"></datalist>
              <p class="hint" id="setup-agent-hint">The one agent that reads what members share. Create it first, on You (New agent), or paste one from another pod.</p>
            </div>
          </div>
          <p><button type="submit">Set up the collective</button>${linked ? ` <button type="button" class="ghost" data-setup-forget>Not now</button>` : ""}</p>
          <ol class="hint setup-progress" aria-live="polite" hidden></ol>
        </form>
      </details>
      <p class="step-error error" role="alert" hidden></p>
    </section>`;
}

/** Reads the form; throws, naming the field, before anything is written. */
export function formChoices(form: HTMLFormElement): SetupChoices {
  const value = (name: string) => ((form.elements.namedItem(name) as HTMLInputElement | null)?.value ?? "").trim();
  const sharing = (form.elements.namedItem("sharing") as HTMLInputElement).checked;
  const slug = value("slug");
  const problem = slugProblem(slug);
  if (problem) throw new Error(problem);
  const choices: SetupChoices = { slug, name: value("title"), sharing };
  if (value("slogan")) choices.slogan = value("slogan");
  if (value("description")) choices.description = value("description");
  if (sharing) {
    const agent = value("agent");
    if (!isValidWebId(agent)) throw new Error("The agent's WebID starts with https:// and has no spaces.");
    choices.agent = agent;
  }
  return choices;
}

/**
 * Fills the agent field's suggestions; one agent is filled in, unless something was typed.
 * `prefix` names the field's ids: `setup` here, `sharing` on "Turn on sharing" (src/admin.ts).
 */
export function offerAgents(form: HTMLFormElement, list: PodAgent[], prefix = "setup"): void {
  const options = form.querySelector<HTMLDataListElement>(`#${prefix}-agent-options`);
  const field = form.querySelector<HTMLInputElement>(`#${prefix}-agent`);
  const hint = form.querySelector<HTMLElement>(`#${prefix}-agent-hint`);
  if (!options || !field || !hint || list.length === 0) return;
  options.replaceChildren(
    ...list.map((a) => {
      const o = document.createElement("option");
      o.value = a.webId;
      o.label = a.name;
      return o;
    })
  );
  if (list.length === 1 && !field.value) field.value = list[0].webId;
  hint.textContent =
    list.length === 1
      ? `The one agent that reads what members share: ${list[0].name}, this pod's agent. Another WebID can be pasted instead.`
      : `The one agent that reads what members share: pick one of this pod's ${list.length} agents, or paste another WebID.`;
}

export function bindSetup(app: HTMLElement, ctx: ViewContext): void {
  app.querySelector("[data-setup-forget]")?.addEventListener("click", () => {
    setSetup(null);
    ctx.rerender();
  });
  const form = app.querySelector<HTMLFormElement>("#setup-form");
  if (!form) return;
  const title = form.querySelector<HTMLInputElement>("#setup-title")!;
  const slug = form.querySelector<HTMLInputElement>("#setup-slug")!;
  const sharing = form.querySelector<HTMLInputElement>("#setup-sharing")!;
  const agents = form.querySelector<HTMLElement>("#setup-agents")!;
  // The short name follows the title until it is typed in.
  let slugTouched = false;
  slug.addEventListener("input", () => (slugTouched = true));
  title.addEventListener("input", () => {
    if (!slugTouched) slug.value = slugify(title.value, "").slice(0, 40).replace(/-+$/, "");
  });
  const link = linkFor(ctx.podUrl);
  if (link) {
    // As properties, never as HTML; the event makes the short name follow, as typing does.
    title.value = link.title;
    title.dispatchEvent(new Event("input"));
    form.querySelector<HTMLTextAreaElement>("#setup-description")!.value = link.description;
  }
  const agent = form.querySelector<HTMLInputElement>("#setup-agent")!;
  // This pod's agents, read once when sharing is first ticked (ADR 006 §10:
  // nobody types an agent's WebID by hand when the pod already holds it).
  let found: Promise<PodAgent[]> | null = null;
  sharing.addEventListener("change", () => {
    agents.hidden = !sharing.checked;
    agent.required = sharing.checked;
    if (sharing.checked && !found) {
      found = podAgents(ctx.podUrl).then((list) => {
        offerAgents(form, list);
        return list;
      });
    }
  });

  bindForm(app, "#setup-form", async () => {
    const choices = formChoices(form);
    const list = form.querySelector<HTMLOListElement>(".setup-progress")!;
    list.replaceChildren();
    list.hidden = false;
    const done: SetupProgress[] = [];
    await setUpCollective(ctx.podUrl, ctx.webId, choices, (p) => {
      done.push(p);
      const item = document.createElement("li");
      item.textContent = p.changed ? p.step.label : `${p.step.label}: already there`;
      list.append(item);
    });
    // The screen is drawn again at once: the outcome stays in one line.
    // No link back: the address would come from whoever wrote the set-up link.
    const line = setUpLine(choices.name, done) + (link ? " You can go back to the page that sent you here." : "");
    if (link) setSetup(null);
    toast(line);
    announce(line);
  }, ctx.rerender);
}
