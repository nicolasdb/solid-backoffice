/**
 * "Set up a collective on this pod" (step 1 of docs/slices.md, 4 Dec 2026):
 * a quiet step on Collectives, shown only to an account that runs none. The
 * form opens inline; on submit each write is listed as it is done, then the
 * screen is drawn again from the pod and the run card takes its place.
 * The writes and their order are src/lib/setup.ts's.
 */
import { setUpCollective, setUpLine, slugProblem, type SetupChoices, type SetupProgress } from "./lib/setup";
import { announce } from "./ui/a11y";
import { toast } from "./ui/patterns";
import { isValidWebId } from "./lib/acl";
import { slugify } from "./lib/pod";
import { bindForm } from "./bind";
import type { ViewContext } from "./onboarding";

export function renderSetupStep(): string {
  return `
    <section class="step is-quiet setup-step">
      <details id="setup-details">
        <summary class="step-title">Set up a collective on this pod</summary>
        <form id="setup-form" class="stack">
          <p class="hint">This pod becomes the collective's home: its description, its inbox and its members list live at the root of this pod.</p>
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
              <input id="setup-agent" name="agent" type="url" placeholder="https://…/profile/…#me" />
              <p class="hint">The one agent that reads what members share.</p>
            </div>
            <div class="field">
              <label for="setup-confronters">Confronters' WebIDs (optional, one per line)</label>
              <textarea id="setup-confronters" name="confronters" rows="2" spellcheck="false"></textarea>
            </div>
          </div>
          <p><button type="submit">Set up the collective</button></p>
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
    const confronters = value("confronters").split(/\s+/).filter(Boolean);
    const bad = confronters.find((c) => !isValidWebId(c));
    if (bad) throw new Error(`Not a WebID: ${bad}`);
    choices.agent = agent;
    choices.confronters = confronters;
  }
  return choices;
}

export function bindSetup(app: HTMLElement, ctx: ViewContext): void {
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
  sharing.addEventListener("change", () => {
    agents.hidden = !sharing.checked;
    form.querySelector<HTMLInputElement>("#setup-agent")!.required = sharing.checked;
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
    const line = setUpLine(choices.name, done);
    toast(line);
    announce(line);
  }, ctx.rerender);
}
