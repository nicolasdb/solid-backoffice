/**
 * Switch WebID: end only this app's session, then start sign-in on the
 * issuer. The provider's own cookie is left alone (no end_session), so a
 * provider that still knows the person offers its WebID picker with no
 * password. "Sign out" stays the full forget (`logout`).
 */
import { endAppSession, loginWithIdentifier } from "./auth";

export async function switchTo(identifier: string): Promise<void> {
  await endAppSession();
  await loginWithIdentifier(identifier);
}
