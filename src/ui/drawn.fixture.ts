/**
 * Whether the app's stylesheets draw an element, as a browser decides it: any
 * `display` the app's own rules give wins over the browser's `[hidden]` rule.
 * jsdom's getComputedStyle cannot tell: it weighs its own `[hidden]` rule by
 * specificity alone, and hides what a browser shows. Rules inside `@media`
 * count too, so what only a phone would show is seen.
 */
import { readFileSync } from "node:fs";

function rulesIn(list: CSSRuleList): CSSStyleRule[] {
  return [...list].flatMap((rule) => ("selectorText" in rule ? [rule as CSSStyleRule] : "cssRules" in rule ? rulesIn((rule as CSSMediaRule).cssRules) : []));
}

let rules: CSSStyleRule[] | null = null;

function appRules(): CSSStyleRule[] {
  if (rules) return rules;
  const style = document.createElement("style");
  style.textContent = ["core", "theme", "patterns", "editorial", "backoffice"].map((f) => readFileSync(`src/styles/${f}.css`, "utf8")).join("\n");
  document.head.append(style);
  rules = rulesIn(style.sheet!.cssRules).filter((r) => r.style.getPropertyValue("display"));
  style.remove();
  return rules;
}

export function isDrawn(el: HTMLElement): boolean {
  const own = appRules().filter((r) => el.matches(r.selectorText));
  const important = own.filter((r) => r.style.getPropertyPriority("display") === "important");
  const said = (important.length ? important : own).map((r) => r.style.getPropertyValue("display"));
  if (!said.length) return !el.hidden;
  return said.some((display) => display !== "none");
}
