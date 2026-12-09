/**
 * Where a choice in the account menu goes (solid-kit-core 0.3), decided here so it is tested:
 * onboarding.ts acts on it.
 *
 * A remembered WebID goes as itself, an object: core signs in silently (`prompt=none`) when its
 * provider is not the current session's and still knows the person, so no consent page; same
 * provider, or no answer, is a normal sign-in, once. "Another WebID…" goes as the current
 * provider's address, a string: a normal sign-in where the provider offers its accounts.
 * "Another provider…", or a current provider not known yet: null, sign out and ask.
 */
import type { SwitchChoice } from "solid-kit-core";
import type { Identity, SwitchTarget } from "./auth";

export function switchTarget(choice: SwitchChoice, remembered: Identity[], currentWebId: string): string | SwitchTarget | null {
  if (choice.kind === "identity") return choice.identity;
  if (choice.kind === "another") return remembered.find((i) => i.webId === currentWebId)?.issuer || null;
  return null;
}
