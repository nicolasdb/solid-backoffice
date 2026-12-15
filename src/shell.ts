/**
 * The frame around every signed-in screen (layout A in docs/layout-brief.md,
 * tabs third pass): the brand, the tabs and you on top; on a phone the same
 * tabs become a bar at the bottom. One `<nav>`, restyled by CSS, so there is
 * one list of links for keyboards and screen readers whatever the width.
 *
 * Tabs: Pods, what people sign in for, then Collectives, one tab for all of
 * them (a badge counts requests waiting in the one you run). You (your name,
 * WebID, profile and sign out) sits under the avatar, with a dot while a
 * step is left to do: solid-kit-core's `<solid-account>`, which began as
 * this menu. The element says what was chosen; onboarding.ts does it.
 */
import { renderThemeButton } from "./ui/theme";
import { APP_NAME } from "./config";
import { isCollectives, isPlaces, routeHref, type Route } from "./router";
import { esc } from "./ui/patterns";
import { identities } from "./lib/auth";
import { defineSolidAccount, type SolidAccount, type SwitchChoice } from "solid-kit-core";

export type { SwitchChoice };

export interface Tab {
  label: string;
  icon: "collective" | "places";
  href: string;
  current: boolean;
  badge?: number;
}

/** `route` is the one on screen, after `#/` was resolved to Pods or Collectives. */
export function tabsFor(route: Route, requests = 0): Tab[] {
  return [
    { label: "Pods", icon: "places", href: routeHref({ name: "places", path: "" }), current: isPlaces(route) },
    {
      label: "Collectives",
      icon: "collective",
      href: routeHref({ name: "collectives" }),
      current: isCollectives(route),
      badge: requests || undefined,
    },
  ];
}

const ICONS: Record<Tab["icon"], string> = {
  collective: `<circle cx="12" cy="12" r="8"/><circle cx="12" cy="9" r="1.5"/><circle cx="9" cy="14" r="1.5"/><circle cx="15" cy="14" r="1.5"/>`,
  places: `<path d="M3 7h7l2 2h9v10H3z"/>`,
};

function renderTab(tab: Tab): string {
  const icon = `<svg class="tab-icon" viewBox="0 0 24 24" aria-hidden="true">${ICONS[tab.icon]}</svg>`;
  const badge = tab.badge ? ` <span class="tab-badge">${tab.badge}<span class="visually-hidden"> waiting</span></span>` : "";
  return `<a class="tab${tab.current ? " is-current" : ""}" href="${tab.href}"${tab.current ? ' aria-current="page"' : ""}>${icon}<span class="tab-label">${esc(tab.label)}</span>${badge}</a>`;
}

export interface ShellOptions {
  webId: string;
  name: string | null;
  tabs: Tab[];
  /** Steps of You still to do (name, inbox): a dot on the avatar. */
  todo?: number;
  /** The screen itself; it carries the `data-view-title` heading. */
  body: string;
}

/**
 * The account menu is drawn by `bindShell`, from the attributes written here: they are part of
 * the HTML, so a quiet redraw that only changes the name or the steps left is not skipped.
 */
export function renderShell({ webId, name, tabs, todo = 0, body }: ShellOptions): string {
  return `
    <div class="app-shell">
      <header class="app-top">
        <span class="brand"><span class="brand-mark" aria-hidden="true"></span>${esc(APP_NAME)}</span>
        <nav class="tabs" aria-label="Main">${tabs.map(renderTab).join("")}</nav>
        <div class="account">
          ${renderThemeButton()}
          <solid-account id="account" data-webid="${esc(webId)}" data-name="${esc(name ?? "")}" data-todo="${todo}"></solid-account>
        </div>
      </header>
      <main class="screen-wide">${body}</main>
    </div>`;
}

/** What the menu links to under the name: You, with the steps left to do. */
function youLink(todo: number) {
  return { label: "Your name, agent and inbox", href: routeHref({ name: "you" }), note: todo ? `${todo} to do` : undefined };
}

/** "Change password": the provider's own account page, where logins are changed. No password field lives in this app. */
export function passwordLink(accountPage: string | null | undefined) {
  return accountPage ? [{ label: "Change password", href: accountPage }] : [];
}

export function bindShell(app: HTMLElement, onLogout: () => void, onSwitch?: (choice: SwitchChoice) => void, accountPage?: Promise<string | null>): void {
  defineSolidAccount();
  const account = app.querySelector<SolidAccount>("solid-account#account");
  if (!account) return;
  const todo = Number(account.dataset.todo) || 0;
  Object.assign(account, {
    webId: account.dataset.webid ?? null,
    name: account.dataset.name || null,
    identities,
    links: [youLink(todo)],
    todo,
  });
  // Added when the provider answers: the screen and its buttons never wait for it.
  void accountPage?.then((page) => {
    if (page) account.links = [youLink(todo), ...passwordLink(page)];
  });
  account.addEventListener("solid-account-signout", () => onLogout());
  account.addEventListener("solid-account-switch", (e) => onSwitch?.(e.detail));
}
