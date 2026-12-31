/** Someone is typing or has typed inside `root`: a quiet redraw would lose it (ADR 007, rule 2). */
export function busy(root: HTMLElement): boolean {
  if (document.body.inert) return true; // a change waits to start (src/version.ts), and reads this screen
  const active = document.activeElement;
  if (active && root.contains(active) && active.matches("input, textarea, select")) return true;
  return [...root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")].some(
    (field) => field.value !== field.defaultValue
  );
}
