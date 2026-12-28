/**
 * The signed-in app: what the pods say about you, read once per screen, then
 * the tab the address bar names (src/router.ts) inside the shell
 * (src/shell.ts): Pods (src/places.ts), Collectives (src/collectives.ts; a
 * collective you belong to opens as src/member.ts, the one you run as
 * src/admin.ts, and what either collected lately as src/news-view.ts), and
 * You under the avatar (src/you.ts).
 *
 * Roles are read from the pods, never stored (docs/explanation/membership.md).
 * Every screen reads its state from the pods each time it renders, so someone
 * who comes back tomorrow, or did a step by hand, sees where they really are.
 * A tab switch draws from the last load first and reads behind it (L5).
 */
import { describePodError, exists, isAuthError } from "./lib/pod";
import { sharedWith } from "./lib/sharing";
import { readChoices, type FolderChoices } from "./lib/shared-folders";
import { setUpNewcomer } from "./lib/newcomer";
import { forgetReads } from "./lib/read";
import { discoverOidcIssuer, endAppSession, identities, switchTo } from "./lib/auth";
import { orNull, readDescriptor } from "./lib/provider";
import { switchTarget } from "./lib/switch";
import type { SwitchChoice } from "./shell";
import {
  declaresMembership,
  findRunCollective,
  isListed,
  isNamedBy,
  loadCollective,
  membershipState,
  readOwnProfile,
  type Collective,
  type CollectiveLoadError,
  type HalfMovedError,
  type MemberDeclaration,
  type MembershipState,
} from "./lib/collective";
import { focusView } from "./ui/a11y";
import { busy } from "./ui/typing";
import { renderError, renderPending, toast } from "./ui/patterns";
import { bindRun, loadRun, renderRunView, type RunView } from "./admin";
import { pendingInvite, pendingOpen, setInvite, setOpen, takeNewcomer, takeRoute } from "./invite";
import { bindCollectives, renderCollectivesView } from "./collectives";
import { bindYou, readSource, renderYouView, youTodo } from "./you";
import { forgetAgents } from "./agents-view";
import { bindMember, renderMemberView, loadRoster } from "./member";
import { currentRoute, isPlaces, onRouteChange, replaceRoute, type Route } from "./router";
import { forgetPlaces, mountPlaces, placesFrame, showPlaces, type Group } from "./places";
import { answerFrom, integratorFolder, readInboxAt, readRoster, type Answer } from "./lib/admin";
import { bindShell, renderShell, tabsFor } from "./shell";
import { declared } from "./steps";
import { loadNews, type News } from "./lib/news";
import { bindNews, renderNewsPage, unseenIds } from "./news-view";

/** What every view's buttons need: who is signed in, and how to redraw. */
export interface ViewContext {
  webId: string;
  podUrl: string;
  profile: MemberDeclaration;
  rerender: () => void;
}

export interface CollectiveView {
  collective: Collective;
  state: MembershipState;
  /**
   * The folder you picked for it, or else its suggestion
   * (`sc:suggestedFolder`). `null` when there is neither, or when the
   * collective does not collect shared folders and you never picked one.
   */
  folderUrl: string | null;
  /** Whether you picked it: false means the suggestion, which may not exist yet. */
  chosen: boolean;
  published: boolean;
  /** Other collectives this same folder is shared with: stopping for one says what it does to them. */
  alsoSharedWith: Collective[];
  /** While "pending": the collective's refusal or removal, found in your own inbox. */
  answer: Answer | null;
  /** What it collected lately (src/lib/news.ts): read for a member, when it collects shared folders. */
  news?: News;
  /** Where the provider's ideas board is (`apps.integrator.url`), when it lists one. */
  integrator?: string | null;
}

export interface Loaded {
  /** The collective this account runs: a config.ttl at its own pod root. */
  run: RunView | null;
  /** This account's config.ttl exists but cannot be used. */
  runError: string | null;
  /** A move to collective.ttl that stopped halfway (`relayout.ts`): offered "Finish the move". */
  halfMoved?: { entry: string; before: string } | null;
  profile: MemberDeclaration;
  /** `<pod>/inbox/` exists but the profile does not advertise it. */
  unadvertisedInbox: string | null;
  collectives: CollectiveView[];
  /** Addresses that could not be loaded, with why — shown, never hidden. */
  broken: { address: string; status?: number; reason: string }[];
  /** `org:memberOf` values that are not collectives this app manages. */
  other: string[];
}

/* ── Loading ───────────────────────────────────────────────────────────── */

/**
 * Which collectives to show comes from the person, never from the app: the
 * ones their profile says they belong to, plus the one they were invited to
 * or typed in. Nothing is assumed.
 */
export async function load(webId: string, podUrl: string): Promise<Loaded> {
  // Every read that does not need another one's answer starts at once: on a
  // real network each round of waiting costs a round trip (L5, slices.md).
  const runLoad: Promise<Pick<Loaded, "run" | "runError" | "halfMoved">> = findRunCollective(podUrl)
    .then(async (own) => {
      if (!own) return { run: null, runError: null, halfMoved: null };
      // What it collected, beside the rest of the collective's reads, never in their way.
      const [run, news] = await Promise.all([loadRun(own, webId, podUrl), own.sharing ? readNews(own) : undefined]);
      return { run: news ? { ...run, news } : run, runError: null, halfMoved: null };
    })
    .catch((err) => {
      const half = (err as HalfMovedError).code === "half-moved" ? (err as HalfMovedError) : null;
      return { run: null, runError: describePodError(err), halfMoved: half && { entry: half.entry, before: half.before } };
    });
  const invited = pendingInvite();

  let profile: MemberDeclaration;
  try {
    profile = await readOwnProfile(webId);
  } catch (err) {
    await runLoad; // never left running behind an error screen
    throw err;
  }

  const inboxCheck = profile.inbox ? Promise.resolve(null) : unadvertised(podUrl);
  const addresses = [...profile.memberOf, ...(invited ? [invited] : [])];
  const results = await Promise.allSettled(addresses.map((a) => loadCollective(a)));

  const found: Collective[] = [];
  const broken: Loaded["broken"] = [];
  const other: string[] = [];
  const seen = new Set<string>();

  for (const [i, result] of results.entries()) {
    const address = addresses[i];
    const fromProfile = i < profile.memberOf.length;
    if (result.status === "rejected") {
      const status = (result.reason as CollectiveLoadError).status;
      // A profile can say it belongs to organisations that are not collectives
      // of this kind at all. That is not an error — just not ours to manage.
      if (fromProfile && status === undefined) other.push(address);
      else broken.push({ address, status, reason: describePodError(result.reason) });
      continue;
    }
    const collective = result.value;
    if (seen.has(collective.group)) {
      // Profile names both the old and the new IRI: the one read directly (no note) wins.
      const at = found.findIndex((c) => c.group === collective.group);
      if (found[at].movedFrom && !collective.movedFrom) found[at] = collective;
      continue;
    }
    seen.add(collective.group);
    found.push(collective);
  }

  // Which folder you share with each: your own settings, read once. Unreadable
  // is treated as no choice made: the suggestion is shown, nothing is written.
  const integrator = found.length ? integratorBoard(webId) : Promise.resolve(null);
  const choices: Promise<FolderChoices> = found.length ? readChoices(podUrl).catch(() => new Map()) : Promise.resolve(new Map());
  const views = Promise.all(
    found.map(async (collective): Promise<CollectiveView> => {
      const picked = (await choices).get(collective.group) ?? (collective.movedFrom ? (await choices).get(collective.movedFrom) : undefined);
      // A membership-only collective suggests nothing. A folder picked for
      // it earlier is still checked: it may stay shared with an agent the
      // collective names, and only you can stop that.
      const suggested = collective.sharing && collective.suggestedFolder ? new URL(collective.suggestedFolder, podUrl).href : null;
      const folderUrl = picked ?? suggested;
      const { agent } = collective;
      const declares = declaresMembership(profile, collective);
      // Started with the roster read, kept only for a member: one round trip, not two.
      const news = declares && collective.sharing ? readNews(collective) : undefined;
      const [listed, published] = await Promise.all([
        isListed(collective, webId),
        folderUrl && agent ? sharedWith(folderUrl, webId, podUrl, agent) : false,
      ]);
      const state = membershipState(declares, listed);
      return {
        ...(state === "member" && news ? { news: await news } : {}),
        collective,
        state,
        folderUrl,
        chosen: Boolean(picked),
        published,
        alsoSharedWith: [],
        answer: null,
        integrator: state === "member" ? await orNull(boardFor(collective, integrator)) : null,
      };
    })
  );
  const [{ run, runError, halfMoved }, unadvertisedInbox, all] = await Promise.all([runLoad, inboxCheck, views]);
  for (const view of all) {
    view.alsoSharedWith = all.filter((o) => o !== view && o.published && o.folderUrl === view.folderUrl).map((o) => o.collective);
  }

  // "Pending" is all the roster can say to someone it does not list. Whether
  // the collective answered is in your own inbox: read it only then.
  if (profile.inbox && all.some((v) => v.state === "pending")) {
    const messages = await readInboxAt(profile.inbox).catch(() => [] as Awaited<ReturnType<typeof readInboxAt>>);
    for (const view of all) if (view.state === "pending") view.answer = answerFrom(messages, view.collective.group);
  }

  // An invitation to the collective you run is not an invitation: a
  // collective never joins itself. One to a collective your profile already
  // declares has done its job: it no longer decides where sign-in lands.
  const invitedTo = (c: Collective) => invited === c.group || invited === c.configUrl;
  if (invited && ((run && invitedTo(run.collective)) || all.some((v) => invitedTo(v.collective) && declared(v.state)))) {
    setInvite(null);
  }
  const collectives = all.filter((c) => c.collective.group !== run?.collective.group);
  return { run, runError, halfMoved, profile, unadvertisedInbox, collectives, broken, other };
}

/**
 * What a collective collected lately. `loadNews` never throws by contract;
 * if it does anyway, the collective's screen says it could not be read and
 * the rest of the page is drawn as usual.
 */
function readNews(collective: Collective): Promise<News> {
  return Promise.resolve()
    .then(() => loadNews(collective))
    .catch((err) => ({ items: [], unreadable: "error" as const, detail: err instanceof Error ? err.message : String(err) }));
}

/** `<pod>/inbox/` when it exists although the profile does not advertise it. */
async function unadvertised(podUrl: string): Promise<string | null> {
  const candidate = new URL("inbox/", podUrl).href;
  return (await exists(candidate)) ? candidate : null;
}


/* ── Screens ───────────────────────────────────────────────────────────── */

/** Stops following the address bar: set while signed in, cleared at sign-out. */
let stopRouting: (() => void) | null = null;
/** A newer render (another tab clicked meanwhile) wins over an older one. */
let renderCount = 0;

/**
 * The last load, in memory only (never browser storage), so switching tabs
 * draws at once while the pods are read again behind it (L5). Rosters are
 * kept per collective for the same reason. Cleared at sign-out.
 */
let last: { webId: string; data: Loaded; rosters: Map<string, Roster> } | null = null;
type Roster = Awaited<ReturnType<typeof loadRoster>>;
/** What is on screen, to tell whether a quiet redraw would change anything. */
let drawn = "";

/**
 * `fromMemory` is set only when the address bar changes: the tab is drawn
 * from the last load, then redrawn if the pods say something else. Every
 * other render (first visit, after a write, "Try again") reads the pods
 * first, so what a button just did is always what the screen shows.
 */
export async function renderMembership(
  app: HTMLElement,
  webId: string,
  podUrl: string,
  onLogout: () => void,
  fromMemory = false
): Promise<void> {
  const rerender = () => renderMembership(app, webId, podUrl, onLogout);
  const leave = () => {
    stopRouting?.();
    stopRouting = null;
    last = null;
    forgetReads();
    forgetPlaces();
    forgetAgents();
    // The sign-in screen has no tabs; leave no route in the address.
    history.replaceState(null, "", location.pathname + location.search);
  };
  const logout = () => {
    leave();
    onLogout();
  };
  // Switch WebID forgets what sign-out forgets, but ends only the app's session (lib/switch.ts:
  // a remembered WebID goes as itself, silent when its provider allows).
  const switchWebId = async (choice: SwitchChoice) => {
    const target = switchTarget(choice, identities.list(), webId);
    if (!target) return logout();
    leave();
    try {
      await switchTo(target);
    } catch (err) {
      // A silent switch keeps the session until the provider answers: end it, so signed out here is true.
      await endAppSession().catch(() => {});
      toast(`Could not switch: ${describePodError(err)}`);
      onLogout();
    }
  };
  stopRouting ??= onRouteChange(() => renderMembership(app, webId, podUrl, onLogout, true));
  const mine = ++renderCount;

  const newcomer = takeNewcomer(webId);
  if (newcomer) {
    app.innerHTML = `<main class="screen stack">${renderPending("Setting up your name and your inbox…")}</main>`;
    try {
      await setUpNewcomer(webId, podUrl, newcomer.name);
    } catch (err) {
      // The steps below read the pods, so whatever was not done shows as to do.
      toast(`Your account is ready, but setting it up stopped: ${describePodError(err)} The steps below finish it.`);
    }
  }

  const draw = async (data: Loaded, rosters: Map<string, Roster>, quiet: boolean): Promise<void> => {
    const screen = await compose(app, data, rosters, webId, podUrl, rerender);
    if (mine !== renderCount) return;
    if (data.profile.name) identities.remember({ webId, name: data.profile.name });
    const html = renderShell({ webId, name: data.profile.name, tabs: screen.tabs, todo: youTodo(data.profile), body: screen.body });
    if (quiet && (html === drawn || busy(app))) return;
    const focused = quiet ? document.activeElement?.id : undefined;
    app.innerHTML = html;
    drawn = html;
    bindShell(app, logout, switchWebId);
    screen.bind();
    if (!quiet) focusView(app);
    else if (focused) document.getElementById(focused)?.focus();
  };

  const kept = fromMemory && !newcomer && last?.webId === webId ? last : null;
  // Inside Places, a move between folders redraws Places only: the tabs and
  // the collectives stay as they are, and nothing about them is read again.
  if (kept && isPlaces(currentRoute()) && app.querySelector("#places")) {
    await showPlaces(currentRoute());
    return;
  }
  if (kept) {
    await draw(kept.data, kept.rosters, false);
    // Behind the drawn tab: read the pods again, redraw only on a change.
    try {
      const data = await load(webId, podUrl);
      if (mine !== renderCount) return;
      last = { webId, data, rosters: new Map() };
      await draw(data, last.rosters, true);
    } catch {
      /* the tab from memory stays; the next write or visit reads again */
    }
    return;
  }

  if (!app.querySelector(".app-shell")) {
    app.innerHTML = `<main class="screen stack">${renderPending("Reading your profile and your collectives…")}</main>`;
  }

  let data: Loaded;
  try {
    data = await load(webId, podUrl);
  } catch (err) {
    if (mine !== renderCount) return;
    last = null;
    app.innerHTML = `<main class="screen stack">${renderError({
      title: isAuthError(err) ? "Your session ended" : "Could not read your profile",
      detail: describePodError(err),
      action: { label: "Try again", id: "retry" },
      technical: err instanceof Error ? err.message : String(err),
    })}</main>`;
    app.querySelector("#retry")!.addEventListener("click", rerender);
    focusView(app);
    return;
  }
  if (mine !== renderCount) return;
  last = { webId, data, rosters: new Map() };
  await draw(data, last.rosters, false);
}

/**
 * Where `#/` lands: what an open link named (in Pods when it is on your pod,
 * read with your WebID when it is someone else's), then Collectives while an
 * invitation waits (joining is the one thing waiting on you), then the
 * collective link that was open before sign-in (`#/c/…`, `#/c/…/new`; taken
 * once), Pods otherwise. An invitation or open link wins over it: it was
 * chosen on purpose just now. The address bar then says which.
 */
export function landing(podUrl: string): Route {
  const open = pendingOpen();
  setOpen(null);
  const saved = takeRoute();
  const route: Route = open
    ? open.startsWith(podUrl)
      ? { name: "places", path: open.slice(podUrl.length) }
      : { name: "followed", address: open }
    : pendingInvite()
      ? { name: "collectives" }
      : (saved ?? { name: "places", path: "" });
  replaceRoute(route);
  return route;
}

/** The tab the address bar names, as HTML plus what binds its buttons. */
async function compose(
  app: HTMLElement,
  data: Loaded,
  rosters: Map<string, Roster>,
  webId: string,
  podUrl: string,
  rerender: () => void
): Promise<{ tabs: ReturnType<typeof tabsFor>; body: string; bind: () => void }> {
  const ctx: ViewContext = { webId, podUrl, profile: data.profile, rerender };

  let route = currentRoute();
  if (route.name === "home") route = landing(podUrl);
  let body: string;
  let bind: () => void;
  const target = route.name === "collective" || route.name === "news" ? route.address : null;
  const memberIndex = target ? data.collectives.findIndex((c) => declared(c.state) && sameCollective(c.collective, target)) : -1;

  const runTarget = target && data.run && sameCollective(data.run.collective, target) ? data.run : null;
  // What it collected: for the one you run, or one you are a member of.
  const memberTarget = memberIndex >= 0 && data.collectives[memberIndex].state === "member" ? data.collectives[memberIndex] : null;
  const newsOf = route.name === "news" ? (runTarget ?? memberTarget) : null;
  if (route.name === "news" && !newsOf && memberIndex >= 0) {
    // Asked to join, not accepted yet: the collective itself, where that is said.
    route = { name: "collective", address: route.address };
    replaceRoute(route);
  }

  if (newsOf) {
    const { collective, news } = newsOf;
    body = renderNewsPage(collective.name, collective.configUrl, news, unseenIds(news, webId, collective.group));
    bind = () => bindNews(app, news, webId, collective.group, rerender);
  } else if (runTarget) {
    const run = runTarget;
    body = renderRunView(run);
    bind = () => {
      bindRun(app, run, rerender);
      bindNews(app, run.news, webId, run.collective.group, rerender);
    };
  } else if (memberIndex >= 0) {
    const view = data.collectives[memberIndex];
    const key = view.collective.configUrl;
    let roster = rosters.get(key);
    if (!roster) {
      roster = await loadRoster(view.collective);
      rosters.set(key, roster);
    }
    body = renderMemberView(view, memberIndex, roster, webId, podUrl, data.profile.inbox !== null);
    bind = () => {
      bindMember(app, view, memberIndex, ctx);
      bindNews(app, view.news, webId, view.collective.group, rerender);
    };
  } else if (isPlaces(route)) {
    body = placesFrame();
    const names = agentNames(data);
    const placesRoute = route;
    bind = () =>
      void mountPlaces(app.querySelector<HTMLElement>("#places")!, placesRoute, {
        webId,
        podUrl,
        names,
        loadGroups: () => groupsOf(data, names),
      });
  } else if (route.name === "you") {
    body = renderYouView(data, webId, podUrl, await readSource(webId));
    bind = () => bindYou(app, data, ctx);
  } else {
    // Collectives, or a collective that is no longer yours (left, removed, typed by hand).
    if (route.name !== "collectives") {
      route = { name: "collectives" };
      replaceRoute(route);
    }
    body = renderCollectivesView(data, webId);
    bind = () => bindCollectives(app, data, ctx);
  }
  return { tabs: tabsFor(route, data.run?.requests.length ?? 0, anyNew(data, webId)), body, bind };
}

/** Whether any collective you run or belong to collected something you have not seen. */
function anyNew(data: Loaded, webId: string): boolean {
  const run = data.run;
  if (run?.news && unseenIds(run.news, webId, run.collective.group).size) return true;
  return data.collectives.some((v) => v.state === "member" && unseenIds(v.news, webId, v.collective.group).size > 0);
}

/** WebIDs the app can put a name on, for "who can read it". */
function agentNames(data: Loaded): Map<string, string> {
  const names = new Map<string, string>();
  for (const c of [...(data.run ? [data.run.collective] : []), ...data.collectives.map((v) => v.collective)]) {
    if (c.agent) names.set(c.agent, `${c.name}'s agent`);
  }
  for (const m of data.run?.members ?? []) {
    if (m.profile?.name) names.set(m.webId, m.profile.name);
  }
  return names;
}

/**
 * The collectives whose members the permissions panel offers as chips, one
 * WebID each (ADR 006 §2). Someone is "left" when the roster keeps their
 * short name but no longer lists them (a removal), or, for the collective
 * you run, when their own profile no longer declares it. A roster you cannot
 * read gives no chips; nothing is guessed.
 */
async function groupsOf(data: Loaded, names: Map<string, string>): Promise<Group[]> {
  const collectives = [
    ...(data.run ? [data.run.collective] : []),
    ...data.collectives.filter((c) => c.state === "member").map((c) => c.collective),
  ];
  const read = await Promise.allSettled(collectives.map((c) => readRoster(c)));
  const groups: Group[] = [];
  read.forEach((result, i) => {
    if (result.status === "rejected") return;
    const collective = collectives[i];
    const { members, nicks } = result.value;
    const listed = new Set(members.map((m) => m.webId));
    const leftOwnSide = collective === data.run?.collective
      ? new Set(data.run.members.filter((m) => m.state === "left").map((m) => m.webId))
      : new Set<string>();
    const label = (webId: string) => names.get(webId) ?? nicks.get(webId) ?? webId;
    groups.push({
      name: collective.name,
      ...(collective.agent ? { agent: collective.agent } : {}),
      members: members.filter((m) => !leftOwnSide.has(m.webId)).map((m) => ({ webId: m.webId, label: label(m.webId) })),
      left: [
        ...[...nicks.keys()].filter((w) => !listed.has(w)),
        ...leftOwnSide,
      ].map((webId) => ({ webId, label: label(webId) })),
    });
  });
  return groups;
}

/** A collective is named by its entry file, its group IRI, or the IRI it had before it moved. */
function sameCollective(collective: Collective, address: string): boolean {
  return isNamedBy(collective, address);
}

/** The board, when you can open this collective's ideas folder: without it the board has nothing to show. */
async function boardFor(collective: Collective, board: Promise<string | null>): Promise<string | null> {
  const address = await board;
  return address && (await exists(integratorFolder(collective)).catch(() => false)) ? address : null;
}

/** Where the provider's ideas board is, or null for any reason: a button that is missing is better than a broken view. */
async function integratorBoard(webId: string): Promise<string | null> {
  try {
    return (await readDescriptor(await discoverOidcIssuer(webId)))?.integrator ?? null;
  } catch {
    return null;
  }
}
