/**
 * Sign-in comes from solid-kit-core (solid-kit ADR 015): one package, versioned,
 * instead of the kit's auth.ts copied here. This file only makes the app's one
 * session, so every `import { authFetch } from "./lib/auth"` and every
 * `vi.mock("./lib/auth")` keeps working.
 *
 * restoreAddress stays on (core's default): the backoffice has hash routes, and
 * a reload goes through the provider, whose redirect has no fragment; core
 * puts the address from before the round trip back.
 */
import { createAuth, createIdentities } from "solid-kit-core";
import { APP_NAME, SESSION_ID } from "../config";

export {
  clientIdFor,
  discoverOidcIssuer,
  redirectUrlFrom,
  resolveOidcIssuer,
  restoredAddress,
  type Identities,
  type Identity,
  type LoginState,
  type SwitchTarget,
} from "solid-kit-core";

const auth = createAuth({ sessionId: SESSION_ID, clientName: APP_NAME, restoreAddress: true });

export const { completeLogin, loginWithIdentifier, logout, switchTo, endAppSession, getSession, authFetch } = auth;

/**
 * The WebIDs signed in on this browser, for the account menu's "switch". The key is the one the
 * backoffice always used, so the list people already have is kept.
 */
export const identities = createIdentities("backoffice:identities");
