/**
 * A collective moved from `config.ttl#name` to `collective.ttl#name`
 * (solid-kit ADR 006 §10, step 8). The owner tells each member
 * (`tellMembers`, an `as:Move` in their inbox); a member follows
 * (`followMove`): profile, own choices, a new announcement when sharing,
 * then the message. A notification is a trigger, never data: the member
 * re-reads the forwarding note on the collective's own pod first.
 */
import { buildMove, buildAnnounce, forwardingTarget, loadCollective, profileDocOf, profileEdits, readOwnProfile, sendToInbox, updateOwnProfile, type Collective } from "./collective";
import { deleteMessage, readInboxAt, readPerson, readRoster } from "./admin";
import { readTurtle } from "./read";
import { moveChoice, readChoices } from "./shared-folders";
import { sharedWith } from "./sharing";

export interface MoveReport {
  /** Members whose inbox took the message. */
  told: string[];
  /** Members who advertise no inbox: the owner tells them another way. */
  noInbox: string[];
  failed: { webId: string; reason: string }[];
}

const reasonOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * Sends each member listed in the roster an `as:Move`. `collective` is the
 * moved one as loaded after the move (its `movedFrom` is the old IRI); a
 * collective that did not move is refused, nothing is sent.
 */
export async function tellMembers(collective: Collective, owner: string): Promise<MoveReport> {
  const from = collective.movedFrom;
  if (!from) throw new Error(`${collective.name} has not moved: there is nothing to tell its members.`);
  const summary = `${collective.name} moved to ${collective.group}: open your backoffice and follow the move.`;
  const message = buildMove(owner, from, collective.group, summary);
  const { members } = await readRoster(collective);
  const report: MoveReport = { told: [], noInbox: [], failed: [] };
  await Promise.all(
    members
      .filter((m) => m.webId !== owner)
      .map(async ({ webId }) => {
        const person = await readPerson(webId);
        if (!person.profile) return void report.failed.push({ webId, reason: person.problem ?? "Their profile could not be read." });
        const inbox = person.profile.inbox;
        if (!inbox) return void report.noInbox.push(webId);
        try {
          await sendToInbox(inbox, message);
          report.told.push(webId);
        } catch (err) {
          report.failed.push({ webId, reason: reasonOf(err) });
        }
      })
  );
  return report;
}

/**
 * Deletes the `as:Move` messages in your own inbox that say this move
 * (same object and target): followed from the collective's page, the
 * message was never given. Guarded: a failure here never undoes the follow.
 */
async function clearMoves(inbox: string, from: string, to: string): Promise<void> {
  try {
    const moves = (await readInboxAt(inbox)).filter((m) => m.rawType === AS_MOVE && m.object === from && m.target === to);
    await Promise.all(moves.map((m) => deleteMessage(m.url).catch(() => undefined)));
  } catch {
    // The follow is done; a message left behind can be deleted by hand.
  }
}

const AS_MOVE = "https://www.w3.org/ns/activitystreams#Move";

/** What following changed; all false when there was nothing left to do. */
export interface Followed {
  profile: boolean;
  choice: boolean;
  announced: boolean;
}

/**
 * Follows a move, in this order: (1) `org:memberOf` in your profile, (2)
 * `sc:collective` in `settings/collectives.ttl`, (3) a new `as:Announce` to
 * the collective's inbox when you share a folder with it, (4) the `as:Move`
 * message deleted. Run again after a failure it finishes what is left, and
 * once done the profile and choice are untouched; the announcement is sent
 * whenever the folder is shared, so a retry after a failed send still
 * announces (an extra one is harmless: the puller dedups).
 */
export async function followMove(webId: string, podUrl: string, from: string, to: string, messageUrl?: string | null): Promise<Followed> {
  // A notification is a trigger: anyone can POST to an inbox. The collective's own pod decides.
  const docUrl = profileDocOf(from);
  const res = await readTurtle(docUrl);
  if (!res.ok) throw new Error(`Could not check ${docUrl} (${res.status}): nothing was changed.`);
  if (forwardingTarget(await res.text(), docUrl, from) !== to) {
    throw new Error(`${docUrl} does not say it moved to ${to}: nothing was changed.`);
  }

  const profile = await readOwnProfile(webId);
  const named = profile.memberOf.includes(from);
  if (!named && !profile.memberOf.includes(to)) throw new Error("Your profile does not say you belong to this collective: nothing was changed.");
  const choices = await readChoices(podUrl).catch(() => new Map<string, string>());
  const folder = choices.get(from) ?? choices.get(to) ?? null;
  const pendingChoice = choices.has(from);

  if (named) await updateOwnProfile(webId, profileEdits.move(from, to));
  if (pendingChoice) await moveChoice(podUrl, from, to);

  let announced = false;
  if (folder) {
    const collective = await loadCollective(to);
    if (collective.sharing && (await sharedWith(folder, webId, podUrl, collective.agent))) {
      await sendToInbox(collective.inbox, buildAnnounce(webId, folder, collective.group));
      announced = true;
    }
  }
  if (messageUrl) await deleteMessage(messageUrl);
  else if (profile.inbox) await clearMoves(profile.inbox, from, to);
  return { profile: named, choice: pendingChoice, announced };
}
