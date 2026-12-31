# Sharing with a collective

What a member sees and does. How the collective collects (snapshots,
versions, statuses) is
[ADR 006 §1 and §3](https://github.com/nicolasdb/solid-kit/blob/main/docs/adr/006-membership-and-publication-by-pull.md),
because the collective's agent does it, not this app.

## When

Sharing is offered as soon as you ask to join, so you can prepare. The
collective only collects once it has accepted you; until then the screen
says so.

## Folder

You pick the folder (slice G, 16 Oct 2026). The collective's `config.ttl`
only suggests one (`sc:suggestedFolder`, such as `output2/hyperscope/`), or
none; the picker offers it first, then the first two levels of your pod. A
collective of members only (no `sc:feature sc:Sharing`,
[collective files](../reference/collective-files.md#configttl)) offers no
sharing at all, and says so. The root,
`profile/`, `settings/` and `inbox/` are never offered: apps depend on them.
A folder can be shared with several collectives.

Before you share, the screen answers the
[four questions](four-questions.md): who (the collective's agent), what (the
folder and everything in it, Read only), why (it keeps a copy of each
version), and what if not.

Your choice is kept in `settings/collectives.ttl`
([reference](../reference/collectives-file.md)), readable by you and your
own agents only, so your agent knows where to put your contributions.

Sharing **adds** to the folder's rules, it never replaces them, the same as
adding a person in the access panel: the collective's agent Can read, each
agent your profile names (`acl:delegates`) Can edit, so it can deliver
files, and everyone the folder already named keeps what they had. A folder
without rules of its own gets a copy of the ones it followed, plus these.
A folder that does not exist yet is created starting from you and your
agents only, and so is any missing folder above it: nothing new turns
public. (Which rules apply where: [access rules](access-rules.md).) The
grant is the consent: it lives on your pod and you can remove it there.
(Overruled: until 16 Oct 2026 the folder was the app's, `output2/<name>/`,
and its rules were set whole.)

Everything you put in that folder is shared, including files added later.
The screen says so.

## After you share

There is no "send" button, and nothing to send per file.

**The announcement is sent once per folder.** Right after the grant, the
backoffice posts an `as:Announce` in the collective's `inbox/`. It says
"follow this folder", nothing more. It is not sent again when you add a
file, so a collective's `inbox/` holds one announcement per shared folder
(one more each time a folder is shared again), never one per file. An
announcement starts the following; it does not start a collection.

**The collective's agent then checks the folder on a schedule.** Each pass
lists every folder it follows; on Maps of Making a pass runs every 5
minutes (the instance sets it). A file you add or change is found by the
next pass, with no step on your side:

- **A new file, or new content in a file:** the agent keeps a dated copy
  (a snapshot) on the collective's pod. When the collective has a channel,
  one message per pass names you and the file, never a line of it.
- **A file put back with the same bytes** (deleted, then uploaded again):
  nothing. No copy, no message. The agent compares the content, not the
  date.
- **A file deleted:** marked as removed, and the copies are kept (Undo,
  below). No message.

Why a schedule: nothing tells the collective that a file changed. A
message per file would rest on every app you write with sending one, and
an editor, a pad or a sync tool does not. Solid notifications can (the
provider tells the agent when a followed folder changes, ADR 006 §4), but
that trigger is not built yet. Until then the schedule is the only one,
and it stays afterwards as the catch-up for missed notifications. Its cost
is one listing per folder per pass; a file is read only when its date or
size changed.

How a pass works, step by step: the connector's README,
[A collective's pull](https://github.com/nicolasdb/solid-css-overlay/blob/main/mcp-connector/README.md#a-collectives-pull).

Members see what was collected in Collectives → New: one line per file or
pad, newest first, with who shared it and when, and the unseen ones marked.
The record is `collective/snapshots/sources.ttl` on the collective's pod
(ADR 006 §10), and pads saved to `snapshots/pad/`. "Seen" stays in this
browser: another browser starts again, with the last 7 days as new.

## Undo

Nothing already collected is ever removed, by either side.

- **Delete a file** from your folder: the collective marks it as removed and
  keeps the copies it made. Putting the same file back changes nothing; a
  changed one is copied again.
- **Stop sharing** asks first what the folder's rules become, each choice
  in words: who can open it after, who loses or gains access.
  - *Keep everything else as it is* (the default): only the collective's
    agent leaves the rules. Another collective it is shared with, your
    agents and anyone else the folder names keep their access.
  - *Follow the folder above again*: the folder's own `.acl` is deleted,
    so it follows what the folder above passes on. Offered when it has
    rules of its own, and only if the folder above lets in nobody new and
    keeps you in: otherwise the screen says why it is not offered. Pods can
    still do it, unless it would leave you out.
  - *Only you and your agents*: offered while anyone else is still named.

  No choice, nor its Undo, opens anything to someone who could not open it
  before. A rule that covers the folder but not what is inside (`acl:accessTo`
  without `acl:default`, common from other apps) stays that way, and the
  screen names who it is for. An agent with Read on the folder only is not
  counted as shared with: sharing gives it Read on what is inside too, and
  none of its other modes there.

  The screen says when another collective would lose the folder too, and
  when the collective could still read it through the folder above. A
  public folder stays public if you keep it so, but it is no longer
  shared: "shared" means the collective's agent is named in its rules,
  not that anyone may read it. Stopping also forgets the folder in
  `settings/collectives.ttl`, so your agents stop writing there for that
  collective, and the picker is offered again. One
  conditional write, based on the rules read when the question was asked
  (when the server sends them without a version tag, nothing is changed and
  the screen says why);
  then the collective is told (an `as:Undo` of your announcement, ADR 006
  §1 step 5), so its members table stops listing the folder. Nothing new is
  collected; earlier copies stay. The message's Undo puts the rules back
  exactly as they were, and announces again. It refuses when they changed
  since you stopped, here or in the folder above that it now follows: someone
  removed in the meantime would get back in. If the folder above cannot be read
  again after a stop or an Undo, what was done stands, and the message says to
  look at who can access the folder.
  After stopping, the page names what inside the folder the collective's agent,
  or anyone else the choice shut out, can still open: items with rules of their
  own ([access rules](access-rules.md#still-open-inside)).
- **Leave**: your profile stops declaring the membership. Stopping sharing is
  a separate choice, offered at the same time.

Your documents stay on your pod. Copies stay where they were collected.
Revoking works forward only.
