/**
 * The shell: login → pod discovery → your app.
 *
 * No framework, no router. Screens are functions that replace the contents of
 * `#app`. That is enough for an app of this size, and it is what the three apps
 * this kit was extracted from all converged on independently.
 *
 * `renderHome` hands over to the backoffice's own screens; everything above
 * it is the kit's shell, kept unchanged.
 */
import "./styles/fonts.css";
import "./styles/core.css";
import "./styles/theme.css";
import "./styles/patterns.css";
import "./styles/editorial.css";
import { completeLogin, discoverOidcIssuer, identities, logout } from "./lib/auth";
import { defineSolidAccount } from "solid-kit-core";
import { describePodError, getPrimaryPodUrl, isAuthError } from "./lib/pod";
import { instance, loadInstance } from "./instance";
import { readDescriptor } from "./lib/provider";
import { focusView, trackInputModality } from "./ui/a11y";
import { renderError, renderPending } from "./ui/patterns";
import { renderMembership } from "./onboarding";
import { captureInvite } from "./invite";
import { renderWelcome } from "./signup";
import { wireThemeButton } from "./ui/theme";
import { watchVersion } from "./version";
import { isRunning } from "./bind";
import { hasUnsaved, isWriting } from "./places";
import "./styles/backoffice.css";

const app = document.querySelector<HTMLDivElement>("#app")!;
trackInputModality();
// Once, on #app: every screen draws its theme button inside it, and a
// listener added on each render would cycle the theme twice per click.
wireThemeButton(app);
watchVersion({
  unsaved: () => hasUnsaved() || [...app.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")].some((el) => el.value !== el.defaultValue),
  running: () => isRunning() || isWriting(),
  reload: () => location.reload(),
});

/** Escapes text before it goes into innerHTML — WebIDs and errors are inputs. */
function esc(value: string): string {
  const div = document.createElement("div");
  div.textContent = value;
  return div.innerHTML;
}

async function main(): Promise<void> {
  // Before sign-in: the redirect back from the provider drops the query string.
  captureInvite();
  // Before the session is restored: a silent restore goes through the
  // provider and puts back the address it left from, so a ?start= still
  // there would stay in the address bar of a signed-in screen.
  const start = takeStartMode();
  // Before anything renders: the login screen shows its values.
  await loadInstance();
  // Before any screen is drawn: properties set on a <solid-account> not yet upgraded would hide the element's own.
  defineSolidAccount();
  const state = await completeLogin();
  // Back from a silent switch the provider refused, or that came back as another WebID: core has
  // already started a normal sign-in there and the page is leaving. Draw nothing.
  if (state.redirecting) return;

  if (!state.loggedIn) {
    await renderLoginView(
      state.offline
        ? "Could not reach the identity layer from here — check the connection, or try again from the app's own address."
        : undefined,
      start
    );
    return;
  }

  const webId = state.webId!;
  // For Switch WebID: this browser's list, three fields, never a pod.
  identities.remember({ webId });
  void discoverOidcIssuer(webId).then((issuer) => identities.remember({ webId, issuer }), () => {});
  renderLoadingView(webId);

  try {
    const podUrl = await getPrimaryPodUrl(webId);
    await renderHome(webId, podUrl);
  } catch (err) {
    renderErrorView(webId, err);
  }
}

/** Sign in, or create an account on our provider: src/signup.ts. */
async function renderLoginView(message?: string, mode?: "signup"): Promise<void> {
  // The provider's layout first, so the landing shows pod addresses its way.
  const provider = instance().signupProvider;
  if (provider) await readDescriptor(provider);
  renderWelcome(app, { provider, message, mode });
}

/**
 * `?start=signup` opens the sign-up form directly: the pod server's welcome
 * page links here that way ("Start here", solid-css-overlay#66), so a
 * newcomer does not land on Sign in and look for "Create an account". Read
 * once at start-up, then dropped from the address, so a later sign-out
 * shows Sign in and a signed-in screen never carries it. First version
 * (0.4.0) read it only when drawing Sign in: someone already signed in kept
 * `?start=signup` on every screen.
 */
function takeStartMode(): "signup" | undefined {
  const url = new URL(location.href);
  if (!url.searchParams.has("start")) return undefined;
  const mode = url.searchParams.get("start") === "signup" ? "signup" : undefined;
  url.searchParams.delete("start");
  history.replaceState(history.state, "", url.pathname + url.search + url.hash);
  return mode;
}

function renderLoadingView(webId: string): void {
  app.innerHTML = `
    <main class="screen stack">
      <h1 class="visually-hidden" data-view-title>Connecting</h1>
      <p class="lead">Signed in as <code>${esc(webId)}</code>.</p>
      ${renderPending("Looking for your pod…")}
    </main>
  `;
  focusView(app);
}

/**
 * Pod discovery failed — which, on a pod app, is a routine outcome rather than
 * an exceptional one, and never the user's mistake.
 *
 * Rendered by `renderError` rather than by hand so it cannot become a dead end:
 * the component refuses an error state that offers no way forward. An expired
 * session is the common case here and it has a real answer — sign in again —
 * so the copy says that rather than leaving someone staring at a status code.
 */
function renderErrorView(webId: string, err: unknown): void {
  app.innerHTML = `
    <main class="screen stack">
      ${renderError({
        title: isAuthError(err) ? "Your session ended" : "Could not reach your pod",
        detail: describePodError(err),
        recovery: isAuthError(err)
          ? "Nothing was lost — your work is in the pod, not in this tab. Signing in again brings it back."
          : "Your pod is unaffected. This is about reaching it from here, not about what is in it.",
        action: { label: "Sign in again", id: "logout" },
        technical: err instanceof Error ? err.message : String(err),
      })}
      <p class="meta">Signed in as <code>${esc(webId)}</code>.</p>
    </main>
  `;
  document.querySelector<HTMLButtonElement>("#logout")!.addEventListener("click", async () => {
    await logout();
    await renderLoginView();
  });

  focusView(app);
}

/**
 * Slice A is the whole home screen for now: the member's side of the
 * handshake. The kit's links to /styleguide.html and /guidelines.html went
 * with the kit's placeholder; both pages still ship in dist/.
 */
async function renderHome(webId: string, podUrl: string): Promise<void> {
  await renderMembership(app, webId, podUrl, async () => {
    await logout();
    renderLoginView();
  });
}

main();
