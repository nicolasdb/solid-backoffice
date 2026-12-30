/**
 * Before sign-in: sign in, or create an account on our provider (journey J1).
 *
 * Replaces the kit's login view. Two modes, one primary action each: someone
 * who arrives through an invitation most likely has no account, so they see
 * "Create an account" first; anyone else sees the sign-in form first. The
 * other mode is one click away.
 *
 * The page around the forms, and its words, are src/welcome.ts.
 *
 * Account creation is the CSS account API (`lib/css-account.ts`), which only
 * our provider has: with no `provider` the screen is the plain sign-in form.
 * Everything after the account exists is ordinary Solid: the provider's own
 * page signs the person in, and the home screen sets their name and inbox from
 * the record left here (`invite.ts`).
 */
import { loginWithIdentifier } from "./lib/auth";
import { AccountError, createAccount, emailProblem, passwordProblem, podAddress, usernameProblem } from "./lib/css-account";
import { loadCollective, type Collective } from "./lib/collective";
import { slugify } from "./lib/pod";
import { instance } from "./instance";
import { pendingInvite, pendingOpen, rememberNewcomer, switching } from "./invite";
import { esc } from "./ui/patterns";
import { focusView } from "./ui/a11y";
import { landingCopy, renderHeroText, renderLanding, renderLandingRest, type Invitation } from "./welcome";

export interface WelcomeOptions {
  /** Where accounts are created; null hides account creation. */
  provider: string | null;
  message?: string;
  mode?: "signin" | "signup";
  /** With a file waiting: the field for another server is open, holding this. */
  other?: string;
}

/** The host an invitation points to, or null when there is none, or it is not an address. */
function invitationHost(): string | null {
  const address = pendingInvite();
  if (!address) return null;
  try {
    return new URL(address).host;
  } catch {
    return null;
  }
}

/**
 * The invitation's config.ttl, read once per address before sign-in (it is
 * public, docs/reference/collective-files.md). `null`: it could not be read,
 * and the page keeps the backoffice's words.
 */
const invitations = new Map<string, Promise<Collective | null>>();
const READ_TIMEOUT_MS = 6000;

function readInvitation(address: string): Promise<Collective | null> {
  let read = invitations.get(address);
  if (!read) {
    const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), READ_TIMEOUT_MS));
    read = Promise.race([loadCollective(address).catch(() => null), timeout]);
    invitations.set(address, read);
  }
  return read;
}

/** Already read: used to draw the page at once when switching between the two forms. */
const readInvitations = new Map<string, Collective | null>();

export function renderWelcome(app: HTMLElement, options: WelcomeOptions): void {
  const { provider, message } = options;
  const address = pendingInvite();
  const host = invitationHost();
  // An ?open= link waits: whoever sent it is the way in, a new account is not. An invitation wins.
  const waiting = !address && pendingOpen() !== null;
  const mode = provider && !waiting ? options.mode ?? (host ? "signup" : "signin") : "signin";
  const invitation: Invitation | null = host
    ? { host, collective: address ? readInvitations.get(address) ?? null : null }
    : null;

  const other = mode === "signup" ? "signin" : "signup";
  const switchLabel = provider && !waiting
    ? mode === "signup" ? "I already have an account" : "Create an account"
    : null;

  app.innerHTML = renderLanding({
    copy: landingCopy(invitation, provider, instance().directory !== null),
    invitation,
    panel: mode === "signup" && provider ? signUpForm(provider, message) : waiting ? waitingForm(message, options.other) : signInForm(provider, message),
    panelFirst: waiting,
    switchLabel,
  });

  const switchMode = () => renderWelcome(app, { provider, mode: other });
  app.querySelector("#switch-mode")?.addEventListener("click", switchMode);
  app.querySelector("#nav-switch")?.addEventListener("click", switchMode);
  // A button, not an #how link: after sign-in the fragment is the router's.
  app.querySelector("#to-how")?.addEventListener("click", () => {
    const how = app.querySelector<HTMLElement>("#how")!;
    how.scrollIntoView({ behavior: "smooth", block: "start" });
    how.focus({ preventScroll: true });
  });
  if (mode === "signup" && provider) bindSignUp(app, provider);
  else bindSignIn(app, options);
  focusView(app);

  // Read the invitation, then change only the words: the form, and anything
  // typed in it, stays.
  if (host && address && !readInvitations.has(address)) {
    void readInvitation(address).then((collective) => {
      readInvitations.set(address, collective);
      const hero = app.querySelector<HTMLElement>("#hero-text");
      const rest = app.querySelector<HTMLElement>("#landing-rest");
      if (!collective || !hero || !rest) return;
      const read: Invitation = { host, collective };
      const copy = landingCopy(read, provider);
      hero.innerHTML = renderHeroText(copy, read);
      rest.innerHTML = renderLandingRest(copy);
    });
  }
}

/* ── Sign in ───────────────────────────────────────────────────────────── */

function providerHost(provider: string): string {
  return new URL(provider).host;
}

function identifierField(value: string): string {
  return `
      <div class="field">
        <label for="identifier">Pod or WebID</label>
        <input id="identifier" name="identifier" type="url"
               value="${esc(value)}" required />
        <p class="hint">
          Your pod's address, or your WebID if you don't know which provider
          hosts it: it will be found from your profile.
        </p>
      </div>
      <div><button type="submit">Sign in</button></div>`;
}

/** The host "Continue with" names: the default identifier's; null when there is none. */
function defaultHost(): string | null {
  const { defaultIdentifier } = instance();
  return URL.canParse(defaultIdentifier) ? new URL(defaultIdentifier).host : null;
}

/** A file waits: this backoffice's own server in one click, another one typed, no account to create. */
function waitingForm(message?: string, other?: string): string {
  const host = defaultHost();
  const open = other !== undefined || !host;
  return `
    <form id="login-form" class="stack panel-card">
      <h2>Sign in to open what was shared with you</h2>
      ${switching.account ? `<p class="hint">The server may suggest the account you just used: choose a different one there.</p>` : ""}
      ${host ? `<div><button type="button" id="continue"${open ? ' class="ghost"' : ""}>Continue with ${esc(host)}</button></div>` : ""}
      ${open ? identifierField(other ?? "") : `<p><button type="button" class="link-button" id="other-server">My account is on another server</button></p>`}
      ${message ? `<p class="error" role="alert">${esc(message)}</p>` : ""}
      <hr class="divider">
      <p class="hint">No account, or not sure? Ask the person who sent you the link.</p>
    </form>`;
}

function signInForm(provider: string | null, message?: string): string {
  return `
    <form id="login-form" class="stack panel-card">
      <h2>Sign in</h2>
      ${identifierField(instance().defaultIdentifier)}
      ${message ? `<p class="error" role="alert">${esc(message)}</p>` : ""}
      ${
        provider
          ? `<hr class="divider">
             <p class="hint">No Solid account yet?
               <button type="button" class="link-button" id="switch-mode">Create one on ${esc(providerHost(provider))}</button></p>`
          : ""
      }
    </form>`;
}

function bindSignIn(app: HTMLElement, options: WelcomeOptions): void {
  const form = app.querySelector<HTMLFormElement>("#login-form")!;
  const signIn = async (identifier: string, button: HTMLButtonElement, other?: string) => {
    button.disabled = true;
    button.textContent = "Redirecting…";
    try {
      await loginWithIdentifier(identifier);
    } catch (err) {
      renderWelcome(app, { ...options, mode: "signin", other, message: err instanceof Error ? err.message : String(err) });
    }
  };
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const typed = form.querySelector<HTMLInputElement>("#identifier")?.value.trim();
    if (typed) void signIn(typed, form.querySelector<HTMLButtonElement>("button[type=submit]")!, typed);
  });
  const own = form.querySelector<HTMLButtonElement>("#continue");
  own?.addEventListener("click", () => void signIn(instance().defaultIdentifier, own));
  form.querySelector("#other-server")?.addEventListener("click", () => {
    renderWelcome(app, { ...options, message: undefined, other: "" });
    app.querySelector<HTMLInputElement>("#identifier")!.focus();
  });
}

/* ── Create an account ─────────────────────────────────────────────────── */

// The passphrase toggle: an open eye shows, a struck one hides.
const EYE = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>`;
const EYE_OFF = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><path d="M1 1l22 22"/></svg>`;

const FIELDS = ["name", "username", "email", "password", "confirm"] as const;
type Field = (typeof FIELDS)[number];

const FIELD_OF: Record<string, Field | null> = {
  "bad-username": "username",
  "username-taken": "username",
  "bad-email": "email",
  "email-taken": "email",
  "bad-password": "password",
  provider: null,
};

function signUpForm(provider: string, message?: string): string {
  const field = (id: Field, label: string, input: string, hint = "") => `
    <div class="field">
      <label for="${id}">${label}</label>
      ${input}
      ${hint}
      <p class="error" id="${id}-error" role="alert" hidden></p>
    </div>`;
  return `
    <form id="signup-form" class="stack panel-card" novalidate>
      <div class="step-head"><h2>Create your account</h2><span class="pill">Step 1 of 2</span></div>
      <p class="hint">An account on <code>${esc(providerHost(provider))}</code>, with a pod of your own.</p>
      ${field("name", "Your name", `<input id="name" name="name" type="text" autocomplete="name" required />`,
        `<p class="hint">Shown next to your work, in the collectives you join.</p>`)}
      ${field("username", "Username",
        `<input id="username" name="username" type="text" autocomplete="username"
                autocapitalize="none" spellcheck="false" required />`,
        `<p class="hint">Your pod's address: <code id="pod-address">${esc(podAddress(provider, "your-name"))}</code></p>`)}
      ${field("email", "Email", `<input id="email" name="email" type="email" autocomplete="email" required />`)}
      ${field("password", `Set a passphrase <span class="hint">— a regular password still works</span>`,
        `<div class="secret">
           <input id="password" name="password" type="password" autocomplete="new-password"
                  placeholder="four random words you'll remember" required />
           <button id="reveal" class="secret-toggle" type="button" aria-pressed="false"
                   aria-controls="password confirm" aria-label="Show passphrase"
                   title="Show passphrase">${EYE}</button>
         </div>`,
        `<p class="hint">A passphrase, like <code>correct-horse-battery-staple</code>, is easier to
           remember and far harder to guess than a short password. Length beats symbols.
           At least 8 characters.</p>`)}
      ${field("confirm", "Type it again",
        `<input id="confirm" name="confirm" type="password" autocomplete="new-password" required />`)}
      <div class="panel-actions">
        <button type="submit">Create my account</button>
      </div>
      <p class="hint">
        Next, your provider's page asks for this email and passphrase once, to
        sign you in. Keep it somewhere safe: this provider cannot reset it by
        email yet.
      </p>
      <p class="error" id="signup-error" role="alert" hidden></p>
      ${message ? `<p class="error" role="alert">${esc(message)}</p>` : ""}
      <hr class="divider">
      <p class="hint">Already have a Solid account?
        <button type="button" class="link-button" id="switch-mode">Sign in instead</button></p>
    </form>`;
}

function bindSignUp(app: HTMLElement, provider: string): void {
  const form = app.querySelector<HTMLFormElement>("#signup-form")!;
  const input = (id: Field) => form.querySelector<HTMLInputElement>(`#${id}`)!;
  const address = form.querySelector<HTMLElement>("#pod-address")!;
  const showAddress = () => (address.textContent = podAddress(provider, input("username").value.trim() || "your-name"));

  // The username follows the name until the person types one of their own.
  let usernameEdited = false;
  input("name").addEventListener("input", () => {
    if (usernameEdited) return;
    input("username").value = slugify(input("name").value, "").slice(0, 40).replace(/-$/, "");
    showAddress();
  });
  input("username").addEventListener("input", () => {
    usernameEdited = true;
    showAddress();
  });

  // Typed twice and unseen is how a typo becomes a lockout: let the person look.
  // The eye sits in the first field, where people look for it; it shows both.
  const reveal = form.querySelector<HTMLButtonElement>("#reveal")!;
  reveal.addEventListener("click", () => {
    const show = reveal.getAttribute("aria-pressed") !== "true";
    input("password").type = input("confirm").type = show ? "text" : "password";
    const label = show ? "Hide passphrase" : "Show passphrase";
    reveal.setAttribute("aria-pressed", String(show));
    reveal.setAttribute("aria-label", label);
    reveal.title = label;
    reveal.innerHTML = show ? EYE_OFF : EYE;
  });

  const say = (id: Field | "signup", text: string | null) => {
    const line = form.querySelector<HTMLElement>(`#${id}-error`)!;
    line.textContent = text ?? "";
    line.hidden = !text;
  };

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const values = Object.fromEntries(FIELDS.map((f) => [f, input(f).value.trim()])) as Record<Field, string>;
    values.password = input("password").value;
    values.confirm = input("confirm").value;
    const locked = input("email").readOnly;
    const problems: Record<Field, string | null> = {
      name: values.name ? null : "Write the name people know you by.",
      username: usernameProblem(values.username),
      email: locked ? null : emailProblem(values.email),
      password: locked ? null : passwordProblem(values.password),
      confirm: locked || values.confirm === values.password ? null : "The two do not match.",
    };
    FIELDS.forEach((f) => say(f, problems[f]));
    say("signup", null);
    const first = FIELDS.find((f) => problems[f]);
    if (first) {
      input(first).focus();
      return;
    }

    const button = form.querySelector<HTMLButtonElement>("button[type=submit]")!;
    button.disabled = true;
    button.textContent = "Creating your account…";
    let created = false;
    try {
      const made = await createAccount(provider, values);
      created = true;
      rememberNewcomer({ webId: made.webId, name: values.name });
      button.textContent = "Redirecting…";
      await loginWithIdentifier(provider);
    } catch (err) {
      if (created) {
        const reason = err instanceof Error ? err.message : String(err);
        renderWelcome(app, {
          provider,
          mode: "signin",
          message: `Your account is ready, but the sign-in did not start: ${reason} Sign in with your email and password.`,
        });
        return;
      }
      button.disabled = false;
      button.textContent = "Create my account";
      if (!(err instanceof AccountError)) {
        say("signup", `${err instanceof Error ? err.message : String(err)} Nothing was lost; try again.`);
        return;
      }
      const field = FIELD_OF[err.code];
      if (field) {
        say(field, err.message);
        input(field).focus();
      } else {
        say("signup", err.message);
      }
      if (err.nothingCreated) return;
      // The provider holds a login already: a retry only changes what failed.
      if (err.code === "username-taken") {
        input("email").readOnly = true;
        input("password").readOnly = true;
        input("confirm").readOnly = true;
        say("signup", "Your email and passphrase are saved. Choose another username to finish.");
      }
    }
  });
}
