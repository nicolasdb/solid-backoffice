/**
 * Wiring shared by the backoffice's screens: one write per click, then a
 * re-render from the pods. A failure is shown in the step it came from and
 * nothing re-renders, so what was typed is not lost.
 */
import { describePodError } from "./lib/pod";
import { announce } from "./ui/a11y";

/**
 * "<Verb>… n of m" on the button while a slow action runs, so nobody
 * interrupts it. Returns the step callback: call it with (done, total).
 * Screen readers hear the start, every 5th step and the last one.
 * `offset`/`extra` fold steps of the caller's own around a lib's steps.
 */
export function stepProgress(button: HTMLButtonElement, verb: string, offset = 0, extra = 0): (done: number, total: number) => void {
  return (done, total) => {
    const d = done + offset;
    const t = total + extra;
    button.textContent = `${verb}… ${d} of ${t}`;
    if (d === t || d % 5 === 0) announce(`${verb}… ${d} of ${t}`);
  };
}


export function bindButton(button: HTMLButtonElement, action: () => Promise<void>, after: () => void): void {
  button.addEventListener("click", () => run(button, action, after));
}

export function bindForm(
  app: HTMLElement,
  selector: string,
  action: (form: HTMLFormElement) => Promise<void>,
  after: () => void
): void {
  const form = app.querySelector<HTMLFormElement>(selector);
  if (!form) return;
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    run(form.querySelector("button")!, () => action(form), after);
  });
}

export async function run(button: HTMLButtonElement, action: () => Promise<void>, after: () => void): Promise<void> {
  // A card (.step), or a section holding a table (.step-host), shows its own error.
  const errorLine = button.closest(".step, .step-host")?.querySelector<HTMLElement>(".step-error");
  button.disabled = true;
  if (errorLine) errorLine.hidden = true;
  try {
    await action();
    after();
  } catch (err) {
    button.disabled = false;
    if (errorLine) {
      errorLine.textContent = describePodError(err);
      errorLine.hidden = false;
    }
  }
}
