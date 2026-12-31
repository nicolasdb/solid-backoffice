# Manual test suite

**A kit version is not validated until this has been run against a live
provider.** The automated checks (`npm run verify`) cover the logic and the
design tokens. They do not cover sign-in, and must never be read as if they did:
OIDC needs a browser, a real provider and real credentials, so it is verified by
hand or not at all.

Run this after `npm run dev`, on your own machine, before adopting a kit version
for a new app.

---

## Run record

Copy this block into the repo (or the app's own README) when you complete a run.
A finished run is what backs the claim that the kit works.

```
kit version : 0.1.0
provider    : https://pod.nicolasdb.eu/
browser     : 
date        : 
result      : 
```

A step that fails is a finding to write down, not something to retry until it
passes quietly. "The provider did not prompt for consent" is useful; a blank is
not.

---

## Before you start

```bash
npm install
npm run verify     # typecheck + tests + design audit — all must pass
npm run dev
```

If `npm run verify` fails, stop. There is no point testing sign-in against a kit
that does not pass its own checks.

---

## 1 · The app loads

**Do:** open the dev server URL.

**Expect:** the sign-in screen, styled — heading, explanatory line, a labelled
field prefilled with `defaultIdentifier` (`/instance.json`), one primary button. No unstyled flash
before the CSS lands.

**Observed:**

---

## 2 · Sign in with a pod address

**Do:** leave the prefilled issuer URL (`https://pod.nicolasdb.eu/`) and submit.

**Expect:** the button shows "Redirecting…", then the provider's own login page
appears. Sign in, consent. You land back on the app, which shows your WebID and
the discovered pod root.

This exercises `isOidcIssuer` — the `.well-known/openid-configuration` probe
succeeds and the address is used as the issuer directly, with no profile read.

**Observed:**

---

## 3 · Sign in with a WebID

**Do:** sign out. Enter your WebID (`…/profile/card#me`) and submit.

**Expect:** the same end state, reached differently — an identifier containing
`#` skips the probe entirely and goes to `discoverOidcIssuer`, which reads the
profile document for `solid:oidcIssuer`.

Both paths must work. This is the one that breaks when a profile is served
without the right content type.

**Observed:**

---

## 4 · The session survives a reload

**Do:** while signed in, reload the page.

**Expect:** still signed in, no redirect. `restorePreviousSession` did its job.

**Observed:**

---

## 5 · Session ids do not collide

**Do:** serve a second copy of the kit on a different port with a *different*
`SESSION_ID` in `src/config.ts`. Sign in to both.

**Expect:** both stay signed in independently.

Then set them to the *same* `SESSION_ID` and repeat.

**Expect:** they interfere — this is the failure that forced valisette and the
backoffice onto separate subdomains, and reproducing it once is worth more than
reading the comment about it. Set the ids back to distinct values afterwards.

**Observed:**

---

## 6 · Pod discovery without `pim:storage`

**Do:** sign in with a WebID whose profile has no `pim:storage` triple (an older
pod, or one edited to remove it).

**Expect:** the pod root is still found, via the Link-header walk — **and it is
the user's pod, not the server root.** On a multi-pod server the root advertises
`pim:Storage` too, so a walk that does not stop at the first match silently
returns something unwritable.

**Observed:**

---

## 7 · An expired session reports itself

**Do:** sign in, then invalidate the session (revoke the app in the provider's
UI, or leave it until the token expires) and trigger a pod read.

**Expect:** "the session has expired…" naming the resource — not a raw 401, and
not the server's error graph.

On a private pod an expired token makes *everything* answer 401, existence
probes included, so this is the message that decides whether the next failure is
diagnosable.

**Observed:**

---

## 8 · An unreachable provider says so

**Do:** enter an address that does not resolve, or disconnect and submit.

**Expect:** a message naming the address and suggesting what to check — not
"Failed to fetch".

**Observed:**

---

## 9 · The design system, all three themes

**Do:** open `/styleguide.html`. Use the Light / Dark / High contrast preview.
Then, in the app, set the theme button to "same as this device" and change the
OS appearance, then its "increase contrast" setting, without reloading.

**Expect:** every contrast badge reads AA (AAA in High contrast). Nothing
unreadable in any theme — particularly no token that renders one theme's text
on another theme's ground, which is what a slot defined in only one mode looks
like. "Same as this device" follows the OS live: dark, then High contrast. A
dark OS with nothing chosen still opens light, with no flash of dark.

**Observed:**

---

## 10 · Mobile layout

**Do:** open the app on a real phone with a notch — a simulator will not do,
because `env(safe-area-inset-*)` resolves to zero in most of them.

**Expect:** content clears the notch and the gesture bar. Rotate, and scroll to
the bottom: nothing sits under a browser bar, because the layout uses `dvh`
rather than `vh`.

**Observed:**

---

## UX review

Not machine-checkable. Answer these per release, about whatever screens the app
has grown — the kit's own shell is small enough that most only become real once
an app is built on it.

- Does every step present **at most four** things to hold at once?
- Does every screen have exactly **one** primary action, visually distinct?
- Is the friendly view the default, with the technical one available on demand
  rather than always shown?
- Is progress through anything multi-step **visible**, and grouped into a few
  phases rather than counted in steps?
- Does every mutating action offer an **undo**?
- Does the closing screen **restate the model** rather than just confirming?
- Is any state indicated by **color alone**?
- Does the copy name things as a person would recognize them — a pod, a name on
  the web, who can see what — rather than as the system is built?

Error states carry their own questions, because `renderError` can enforce that
there *is* a way forward but not that the way forward is any good:

- Does every error say **what happened**, **which resource refused**, and **what
  to do next** — and is the "what to do next" something the person can actually
  do from where they are standing?
- Does the copy avoid implying the failure was **their mistake**? An expired
  token, a provider down and a moved pod are all the system's doing.
- Does it say what happened to **their work**? "Nothing was lost" is the
  sentence people are actually looking for, and it must be true when written.
- Is the raw failure available on demand and **not** on the screen by default?

And two from the laws the kit follows without a machine check
([`ux-principles.md`](ux-principles.md)):

- Can someone who **skipped every explanation** still use the app? The paradox
  of the active user says most people will, whatever the onboarding does.
- Does the sign-in field accept the address in whatever shape the person has it
  — WebID, pod URL, with or without a trailing slash?

See [`ux-principles.md`](ux-principles.md) for where these come from.

For a first opinion from someone who has never seen the app: `npm run
test:browser`, then `npm run review:ux`. A Claude Code session gets that run's
screenshots and what the person wanted, nothing else, and writes one page in
`test/browser/reviews/`. It is an opinion to weigh, not a pass.

---

## Slices A and B — the handshake, on the live pod

The protocol is tested against a throwaway CSS 7 with a cast of accounts
(`npm run test:pods`: `member.test.ts`, `admin.test.ts`, `cast.test.ts`), and
the screens against mocks (`src/admin.test.ts`, `src/onboarding.test.ts`). Those
cover name, agent, inbox, join, share, stop sharing, leave, accept, refuse (with
`as:Reject` reaching an inbox), members from both sides, remove, and messages
the app does not understand. **They do not cover a real browser sign-in, the
live pod's own setup, the agent, or whether the copy reads well.** This pass
covers only those. It is short on purpose: a step that a test already runs is
not repeated here.

Use two test accounts on the live pod: one **not** yet a member (Neil's), and
the collective's own. Before starting, the collective's pod is set up as in
[how-to/set-up-a-collective.md](how-to/set-up-a-collective.md), steps 1–6, and
`membres.ttl` has its own `.acl`; if `depots/` or `principles/` exist, they
need one too, or accepting is refused before any write.

1. **Newcomer, in a browser.** Open
   `/?collective=https://pod.nicolasdb.eu/hyperscope/config.ttl` and sign in as
   the test account. Go through name, inbox, join and share on the screen.
   Read every line: is anything wrong, unclear, or blaming the person? Finished
   steps fold to their title.
2. **Collective, in a browser.** Sign in as the collective's account. "You run
   HyperScope" shows the request with the requester's own declarations and a
   suggested short name. Accept it. `membres.ttl` keeps its hand-written
   comments, and the new lines look right to a person reading the file.
3. **Live ACLs.** As the newcomer, reload: "You are a member". If it stays
   "pending", the live `membres.ttl.acl` did not take the grant. That is a
   finding about the live pod, which the throwaway server cannot show.
4. **The agent.** With the folder shared, run the pull procedure: the file is
   picked up. This is the collective's agent, not this app.
5. **Refuse and remove, once each.** Refuse a second request; remove the
   member. "Remove" asks once more. Read the wording of both.
6. **A message it does not understand.** POST a plain-text body to
   `hyperscope/inbox/`. It shows under "Other messages" and can be deleted.
7. **Pick the folder, share, stop** (slice G, 16 Oct 2026). Your profile
   names your agent (You → May act for you). On the collective's tab, the
   picker shows its suggestion first, then your folders; read the four
   questions. Pick a folder that already has someone in its rules (Pods →
   access panel), share: that person is still there, plus the collective's
   agent (Can read) and your agent (Can edit); your agent can write a file
   there. `settings/collectives.ttl` exists, opens for your agent, not in a
   private window; `settings/README.md` reads well. Stop sharing asks
   what the rules become; read every choice's words against the access
   panel. Keep: only the collective's agent is gone. Share again, stop,
   "Follow the folder above again": the folder shows "Inherit from
   parent". Undo from the message: the rules are back as they were. A
   folder right under your pod root is never public after any of these
   (private window). On a new
   account, share the suggestion (it does not exist yet): it and the
   folder above are created, not public (private window), before and after
   Stop sharing.
8. **The collective hears it** (27 Sep 2026). As the collective, the
   members table shows the folder under "Shares"; the member stops
   sharing; reload: the folder is gone from "Shares", and nothing new sits
   under "Other messages". The member shares again: it is back.

Write down anything the copy got wrong, not just what failed.

### Layout pass — layout A, on a desktop and a real phone

Built in slices (docs/slices.md, "Layout pass"); run each part as it lands.

1. **L1, tabs.** As `nicolasdb`: Home, HyperScope and Places (shown as
   coming, not clickable). HyperScope's tab has the folder and Leave;
   Home has no Share button. The back button returns to the previous tab;
   a reload keeps it. As `hyperscope-HQ`: HyperScope's tab is the
   collective you run. On a phone with a notch, the tabs sit at the bottom,
   clear of the gesture bar; nothing hides under it when scrolled to the
   end. Tab through with the keyboard: every tab is reachable, Places is
   skipped. Both themes.
   **Run 26 Sep 2026** on test.nicolasdb.eu, desktop and phone: tabs fine;
   the bar stays at the bottom on both tabs (after long addresses were made
   to wrap); signing in from a tab works (no fragment in the redirect URL).
2. **L2, the collective's own screen.** As `hyperscope-HQ`, HyperScope's
   tab: the name, the counts and the invitation link, which copies itself
   when clicked (on test.nicolasdb.eu; on localhost the address instead).
   Paste the copied link in a private window: it opens the invited welcome.
   Paste it, signed in as another account, into "Join another collective":
   the collective's card appears. Desktop: requests left,
   members right as a table; "Find a member" narrows it by name, short name
   or address. Phone: "Requests · Members · Other" chips scroll to each
   section without changing the address; each member is a block. Home keeps
   only the summary card. Then run steps 3, 5 and 6 of slices A and B above
   on this screen.
   **Run 26 Sep 2026**, desktop: layout fine; the filter matched every row
   (all members share the host) and now searches name, short name and path.
   The header offered the config.ttl address "to give people"; it now gives
   the invitation link, the one thing an owner sends.
3. **Theme switch.** The icon left of the avatar (and in the
   landing's nav) goes light (the default) → dark → same-as-device. The choice survives
   a reload with no flash of the other theme; in a private window it lasts
   until the reload. A dark choice made before Oct 2026 (`backoffice:theme`)
   is still there after the update. Every theme reads well on every tab.
4. **L3, the landing.** Signed out, in a private window, desktop and phone
   (links as in [invite people](how-to/invite-people.md)): `/` shows the backoffice's own page (sign in first, "Create one on
   pod.nicolasdb.eu" one click away; "How it works" scrolls without changing
   the address). `/?collective=https://pod.nicolasdb.eu/hyperscope/config.ttl`
   shows the invited page: HyperScope's card, its folder in step 03, the
   create form first. Add `schema:slogan "…"` to HyperScope's `config.ttl`,
   reload: its text replaces "Your work stays yours."; remove it again. Titles are in Newsreader
   (serif, never bold), not Georgia; the field help and "No Solid account
   yet?" are in the body face, not mono. Both themes.
5. **L4, a member's tab.** As `nicolasdb`, HyperScope's tab: beside Sharing
   and Your membership, "Members" lists the roster (nicolasdb marked
   "(you)", each with a short name) and "Its agent" shows the agent's WebID.
   "Your membership" says which short name the roster gives you. As a
   `test-` account that has asked but is not accepted yet: "Members" says it
   opens once HyperScope accepts you, and nothing says "refused".
   Paste HyperScope's invitation link into "Join another collective" as
   `nicolasdb`: "You already belong to HyperScope." (as `hyperscope-HQ`:
   "You run HyperScope").

**Run record, 26 Sep 2026.** Steps 1–5 run live on test.nicolasdb.eu,
desktop and phone, both themes, including the pending A/B steps 3, 5 and 6.

### J1 — a new account from an invitation (the end-to-end run)

This is also where steps 1, 3, 5 and 6 above get run: the new account is
the non-member they need. Use a private window, and a username starting with
`test-`: CSS 7 cannot delete an account through its API, so it stays.

1. Open `/?collective=https://pod.nicolasdb.eu/hyperscope/config.ttl`. The
   first screen says you are invited and offers "Create an account"; "I
   already have a Solid account" is one click away.
2. Type a name: the username follows it, and the pod's address under it
   changes. Create the account. Try a taken username once (`hyperscope`):
   the error sits on the username field, and the retry keeps the email.
3. The provider's page asks you to sign in. **Spike:** does it ask for the
   password, or only for consent? The app sends `credentials: "include"` when
   creating the account, in case CSS sets its sign-in cookie. Write down which.
   If only consent, drop the "asks for this email and passphrase once" line
   from `src/signup.ts`.
4. Back on the home screen: your name is the heading, "Your inbox" is done,
   and HyperScope offers "Ask to join" as the next action. Nothing asked you
   for either.
5. Ask to join, then run steps 1, 3, 5, 6 above with this account.
6. **Forgot password.** The provider advertises a reset
   (`/.account/login/password/forgot/`). Ask for one with the test
   account's email: does a mail arrive? Write down which. If it does, the
   line under "Create my account" in `src/signup.ts` can say how to reset;
   if not, it only says to keep the passphrase safe.

**Run record, 25 Sep 2026.** Done live: 2 (accept, request sent from a
personal account), 4 (pull and confrontation).

**J1 run, 25 Sep 2026** (`audit: 23 checks passed`; account `test-easy`).
1–2: invitation screen as described; `hyperscope` refused as taken, a
second username accepted on the same account. 3: the provider's page asks
for the password, then consent: the `credentials: "include"` spike does not
spare the password, so the line in `src/signup.ts` stays. 4: name and inbox
done, "Ask to join" is the next action. 5: asked to join, shared
`output2/hyperscope/`, accepted by the collective ("Member: both sides
agree", the share announced). Slices A and B step 1 is done by this run.
6: the provider's reset is disabled, SMTP is not set on the provider:
deferred, not blocking; the sign-up line now only says to keep the
passphrase safe. Still to run: A and B steps 3 (the newcomer's own "You are
a member" after reload), 5 and 6.

## L5 · speed, on the live pod

`test/pods/speed.test.ts` counts the requests one `load()` makes and adds
latency to each; with 300 ms per request, a member's home went from 2555 to
1737 ms and the collective's from 3749 to 1536 ms, and a second load gets 304
for what did not change. **It cannot show a real network, the provider's
CORS, or how the tabs feel.** This pass covers only those. Open the
browser's developer tools on the Network tab, filtered to the pod's host.

1. Sign in and wait for Pods. Click Collectives, then Pods again.
   Each tab appears at once, with no "Reading your profile…" line; the reads
   show up in the Network tab after it.
2. On the second visit to a tab, the profile, `config.ttl` and
   `membres.ttl` answer **304**. If a read fails with a CORS error naming
   `If-None-Match`, write it down: the app then asks again without it, so
   the screens still work, but the provider's CORS needs the header allowed.
3. In a second browser window, change your name on the pod (or ask to join
   from another account). Switch tabs in the first window: the change
   appears a moment after the tab, without a reload.
4. Start typing in "Join a collective", then switch tabs and come back while
   something changed on the pod: nothing you typed on the current screen is
   ever wiped by a redraw.
5. Sign out, sign in as another account: nothing from the first account
   shows, even for a moment.

**Run record, 26 Sep 2026** (test.nicolasdb.eu, `dev` at `1069a19`): 1
passes: faster on the first load, each tab appears at once. 2–5 deferred
(not run yet): the 304s and the provider's CORS for `If-None-Match`, a
change from another window, typing kept, and switching accounts.

---

## C · Pods, on the live pod

Written as each of C1–C6 is built; **run together once C is complete**
(decided 26 Sep 2026). `npm run test:pods` covers the reads and writes on
CSS 7 and `src/places.test.ts` the screen; this pass covers what they cannot:
the provider, a real browser, a phone, both themes.

### C1 · Browse your pod

1. Open **Pods**. "My pod" is current in the side list, named by the end
   of its address (`…/<your pod>/`); no panel is open. The root's folders
   come first, then files, newest change first: Name, Size (a folder's
   count fills in as it is read), Last modified.
2. Click each column heading: the list sorts by it, folders still first;
   a second click turns the order around. **Columns ▾**: hide Size, show
   Type, move it with ↑ / ↓. Reload: the columns are as you left them.
   Show **Who can access it**: each row fills in after the list; the list
   never waits for it.
3. Open a folder, then go back with the browser's Back button: the folder
   seen before appears at once. On the Network tab, its listing answers
   **200** (a folder's list is always read in full), and drawing the list
   sends no `.acl` request.
4. Open a Markdown file: it shows full width as a page (Preview), with no
   side list. Open a JSON file (indented), an image, and a file with no
   preview: Download saves it with its name.
5. `···` on a row: a menu under it (above it on the last rows) with its
   name, Rename, Move and Delete, then who can access it as chips (a name
   each, what they can do on hover; can edit has a green edge). Hovering
   "Who can access it" says where the rules come from ("Its own rules" / "Same as
   projects/"). While the rules are read, nothing in the menu moves. Move's
   list of folders reads in both themes. Escape closes it and focus
   returns to `···`. On a phone (≤ 40rem): the pod picker
   replaces the side list, rows are blocks, and the menu opens as a sheet.
6. Both themes: nothing unreadable in the table, the menu, the drawer or a
   preview.

### C2 · Who can access it

1. `···` on a folder with rules of its own, **Change who can access it**:
   a drawer opens from the right with Only me / Inherit from parent /
   Anyone with the link / Named people, as they are on the pod. Save and
   Cancel stay disabled until you change something. The same drawer opens
   for a file.
2. Add a person by WebID, with or without its `https://`, set them to
   **Can read**, Save. In a private
   window signed in as that person, the item opens; before, it did not.
   Switch them to **Can edit**, Save: the technical rules show Read,
   Append, Write, and never Control for them. WebIDs on your provider show
   without its host (`…/neil/profile/card#me`).
3. A chip "Fill in from <collective>'s members" adds one person; the
   technical rules name their WebID, never the collective.
4. As the collective, remove a member (B), then open an item they were
   granted on your pod: "Left <collective>. Still has access until
   removed."
5. Pick a file that follows its folder: **Inherit from parent** is chosen,
   with "Same as <folder>: …" and a button to open the folder's access.
   Choose Anyone with the link: it says the file stops following its
   folder; Save: it opens in a private window without signing in. Choose
   **Inherit from parent** again: it says its own rules will be removed;
   Save: it follows the folder again and the private window gets 401.
6. Open the drawer in two windows, save in one, then save in the other:
   nothing is written, a message says the rules changed, and the drawer
   shows them as they are now.
7. The pod root (`···` beside the path) offers no Inherit. "Technical
   rules" at the bottom of the drawer opens the raw `.acl`, read only.

8. In a folder that is **Anyone with the link**, give one file inside the same
   access as rules of its own, and add a folder with another such file. Set
   the outer folder to **Only me**, Save: "Saved" shows at once, then a message
   under Save, "Still open inside <folder>", names both files with "Anyone
   with the link can read". In a private window both still open, and the rest does not. Press
   one: its own access opens, and the message is still there. Set it to **Only
   me**, Save: the message names the other one only. Dismiss it with ✕. The
   same on a phone, and on the pod itself.

### C3 · Write files

1. In a folder: **New folder**, a name with a slash is refused in place;
   a new name appears in the list. The same name again: "already there".
2. **New file** `plan.md`: it opens in the editor, side by side on a
   desktop (the source alone on a phone), with its title filled in.
3. Type: "Unsaved changes" shows and Save turns on; the preview follows a
   moment later. Save (or Ctrl/⌘+S): "Saved", the pill goes away.
4. Open the same file in a second window, save there, then save here:
   nothing is written, a notice says someone changed it, your text stays.
   "Save mine over theirs" writes yours; "Replace my text with theirs"
   shows theirs.
5. Type without saving, click Collectives, come back to the file: your text is
   still there. Close: it asks before discarding.
6. **Upload** two files, one with a name already in the folder: one is
   uploaded, the other refused by name; nothing is replaced.
7. Markdown with a `<script>` or a `javascript:` link: the preview shows no
   such link and runs nothing.

### C4 · Rename, move, delete

1. Make a folder `tmp/` with two files and a subfolder that has rules of
   its own (share it with someone in C2). **Rename** `tmp/` to `tmp2/`:
   the menu shows "Copying… Checking the copy… Removing the old place…";
   `tmp2/` holds everything, and the subfolder's menu still says "Its own
   rules". The
   person it was shared with still opens it at the new address.
2. **Move** a file to another folder: only folders you have opened are
   offered; the item, its own folder and anything inside it are not.
3. **Delete** `tmp2/`: it says how many items are inside before anything
   happens; after, the folder is gone.
4. `profile/`, `inbox/`, `settings/` and the pod itself offer no Rename,
   Move or Delete, and say why.
5. Close the tab in the middle of moving a large folder, reopen: the
   original is whole (a copy may be left beside it; nothing is lost).

### C5 · Following

1. **Pods → Follow an address**, paste an address you cannot read: it is
   refused and nothing is kept. Paste one shared with you: it appears in
   the list and in the side list (the phone's place picker).
2. With the Network tab open, go to **Followed**: the only request is
   `settings/following.ttl` on your own pod.
3. Open the followed folder: **Read only**, the note about their access
   log, no New / Upload / Rename. Open a file inside: its preview, and
   Download.
4. Ask its owner to remove your access, then open it: "This account may not
   open it", and "It stays in your list"; the list says "Not readable since …" and keeps it.
5. **Favourite**, then sort by "Favourites first". **Unfollow**, then Undo
   from the message: it is back.
6. In a private window as someone else, `settings/following.ttl` answers
   403 (or 401 signed out).
7. **Open links** (27 Sep 2026). On a collective's screen, the shared
   folder's link opens it in Pods, not the raw pod page. In Pods, a
   folder's `···` menu shows one "Copy link ⧉" between the actions and
   "Who can access it", on every item; its tooltip shows the address
   whole. It copies the pod address itself, and says under it who can open
   it. Compare with the truth, as another account and in a private window,
   for an item only you read, one shared with a person, one in a folder
   shared with an agent, and a public one. **Add a person** opens the panel
   ready to type; **Make it public** picks "Anyone with the link" and waits
   for Save: close it, and the item is still private. **Copy a message to
   send**, and paste it somewhere. With the clipboard refused (the browser's site
   settings), it says "Not copied" and shows the address until you
   dismiss it.
   **Links sent before**: give the folder to someone by name, and write
   `<this app>/?open=<the folder's address>` yourself. In a private window,
   open it: "Sign in to open what was shared with you" comes first, with no
   account to create. Press **Continue with** your server, sign in as that
   person, and you land on the folder read with their WebID, "Follow it"
   beside it. Again in a new private window through **My account is on
   another server**. Sign in as someone it is not shared with: "This account
   may not open it", no "Follow it", the same page for an address that does
   not exist; **Sign in with another account** keeps the folder waiting.
   Add `&collective=<a collective's address>` to the link: the invitation's
   page, as before. Open the same link as
   yourself: it opens in Pods. Paste it into "+ Add an address": the folder
   is followed.
8. **A list that cannot be read** (#80, #87). Follow a folder whose name
   has a space: it is kept as `%20`. In a test account's
   `settings/following.ttl`, put a `{` inside an address: the side list
   says "cannot be read now", Followed names the file and the line, links
   to it, and offers no follow; the file's date does not change.

   **Run record, 18 Dec 2026** (Nicolas): a list written raw by 0.6.1 (a
   space after `…/test`) failed on backoffice.syntonie.be and read whole on
   the dev copy; one Favourite there saved it fixed, and Syntonie read it
   again. The `{` case not run live.

### C6 · Technical rules, advanced mode

1. On a desktop, open the drawer of a folder with rules of its own, open
   "Technical rules" at its bottom, **Edit these rules**. Change a
   person's modes to `acl:Read, acl:Append`: "What changes" says "<name>: can read becomes
   read and add" (or "can edit becomes …").
2. Tap Save once: nothing is written; the button reads "Save anyway: I
   checked these rules". Wait ten seconds: it goes back to Save. Tap twice:
   saved; the drawer shows that person as Custom.
3. Remove `acl:Control` or `acl:Read` from your own line, put your WebID in quotes in place
   of `<` and `>`, or break the Turtle: Save stays disabled and the check says
   why.
4. Edit in two windows and save in both: the second is refused ("changed
   after this screen read them").
5. On a phone (≤ 40rem): the rules show, read only, with no Edit.
6. An item that follows its folder: its technical rules are its folder's,
   with no Edit, and the drawer says to give it rules of its own first.

## D · Your agents, on the live pod

Built 27 Sep 2026 from the canvas page "You · agents (D, first draft)" and
[layout-brief-d](layout-brief-d.md). `npm run test:pods` covers the account
API and the rules on CSS 7 (`test/pods/agents.test.ts`, with a stand-in for
the connector) and `src/agents-view.test.ts` the screen; this pass covers
what they cannot: the provider's cookie, the real connector, claude.ai, a
phone, both themes. Use a throwaway agent name (e.g. "Test agent"), not one
in use.

**Before:** the connector answers the app's origin. pocpod0's
`ONBOARD_CORS_ORIGINS` lists `https://test.nicolasdb.eu` (done 27 Sep
2026; connector status confirmed live); without it, the card says whether
an AI is connected is unknown, and Connect says the connector did not
answer this site. On localhost the provider's cookie is not sent (another
site): the section says agents are managed from an app on the provider's
own site. Run D on a deploy beside its server (test.nicolasdb.eu,
backoffice.mapsofmaking.org).

**Run 27 Sep 2026, test.nicolasdb.eu:** 3 create, 4 connect (claude.ai
connects), 5 two folders granted (read and edit), 6 revoke, 7 delete and
retire (a new "Claude" became `claude-2`) passed. D was closed on that run;
still to run: 1, 2, 8 (optional), 9, 10.

1. **Offered, or why not** (solid-kit ADR 010). Signed in with a WebID whose
   server publishes `provider.json` with `account`, on a backoffice of the
   same site: You has "Your agents" with its list. A server without the
   descriptor (another provider): the section says "Your provider does not
   offer agents. Servers running solid-css-overlay do.", no button. A
   server that offers it, from a backoffice on another site: the section
   says where agents are managed, with a link. A server with `account` but
   no `onboard`: agents, and no Connect to AI. Agents the old backoffice
   made in `agents/` are listed too; your own WebID is not.
2. **The account session.** Right after signing in, the list reads with no
   password. Sign out on the provider's own page (or wait for its cookie to
   lapse), reload You: no password field; a link opens the provider's page
   in a new tab. Sign in there, come back, "I have signed in, read again":
   the list reads.
3. **Create.** New agent → "Test agent", "It may act for me" ticked: the
   address hint reads `…/profile/test-agent#me`. Create: the drawer moves to
   Connect to AI; You's source shows the `acl:delegates` line marked. In
   Pods, `profile/test-agent` exists, is public (open it in a private
   window: it shows `solid:oidcIssuer`, no registration token), and has its
   own rules. The provider's account page lists the WebID.
4. **Connect to AI.** Make the connector URL: shown with Copy, and the
   claude.ai steps. Add it in claude.ai (Settings → Connectors → Add custom
   connector). Close the drawer: the URL is gone from the page. The card
   says Connected as its label, "never used yet", then "last used …" once
   claude.ai has called it.
5. **Choose folders.** A folder with rules of its own and one that follows
   its parent: tick both (Can read, Can edit). Save: the card counts them
   ("Can edit 1 folder and read 1"); Choose folders shows them ticked. In
   Pods, each has its own rules with the agent added and everyone who
   could reach it before still there. In claude.ai, the agent lists the
   folder it can read and is refused elsewhere.
6. **Revoke.** `···` → Revoke the connector: "Not connected · its
   connector was revoked", the count ends "if connected again";
   claude.ai's next call fails. Connect again: a new URL works.
7. **Delete.** `···` → Delete the agent…: the steps name the folders found.
   First tap arms, second deletes. Then: the folders' rules no longer name
   it, your profile no longer does, the account page no longer lists it,
   `profile/test-agent` still exists with no `solid:oidcIssuer`. New agent
   "Test agent" again: the hint still says `test-agent`, the created one is
   `test-agent-2`.
8. **A step that fails** (optional): make a folder's rules something the
   app cannot represent (C6) and give that folder to an agent: refused, the
   message says why, nothing else changed.
9. **The card's states.** An agent left at Later shows the three steps with
   Connect to AI as the primary button; connected with no folder, the
   warning and Choose folders primary. The `···` menu closes on a click
   elsewhere and on Escape.
10. **Phone and themes.** On a phone the card has no identity line, the
   drawer takes the screen and the folder rows stay readable; both themes.

## Tabs, third pass · Pods first, one Collectives tab, You under the avatar

Built from the canvas page "Tabs (third pass)" and
[layout-brief](layout-brief.md) (tabs third pass). Desktop and a phone,
both themes.

1. **Landing.** Sign in: Pods opens (`#/p/`). Open an invitation link
   (`?collective=`) signed in as an account that has not joined: it opens
   on Collectives (`#/c`) with "Join …" in view.
2. **Tabs.** Two: Pods, Collectives, whatever you belong to. As
   `hyperscope-HQ` with a request waiting, Collectives has a count; Pods
   still opens first. On a phone the bottom bar holds the same two.
3. **Collectives.** The one you run, the ones you belong to (with their
   state), joining by address. Open one: the path reads "Collectives /
   HyperScope" and Collectives stays the current tab; the path's link goes
   back. A collective you left or never joined, typed in the address bar,
   goes back to the list.
4. **The avatar.** Click it: your name, your WebID (click copies it
   whole), "Your name, agent and inbox", Sign out. Escape or a click
   elsewhere closes it. An account without an inbox shows a dot on the
   avatar and "1 to do" in the menu.
5. **You** (`#/you`). The three steps as before (name, inbox, agent), and
   beside them "Source · profile/card": the card as your pod holds it, read
   only, the lines `foaf:name`, `ldp:inbox`, `acl:delegates` and each
   `org:memberOf` marked ("Your name", "Joined HyperScope"…). Change your
   name: the marked line changes with it. "Open in Pods" opens the same
   file in Pods. A profile that links an extended profile in your pod
   shows it below, with its address ([extended profile](#extended-profile--a-webid-on-your-own-domain)).

## E · A member's agents read what the member reads

On the live pod, as the collective's account, before onboarding the first
member through the new flow.

1. **Folders ready.** Each of `depots/`, `confrontations/`, `chantiers/`,
   `briefs/`, `principles/` that exists has rules of its own (Pods, `···`,
   Who can access it: not "Same as"). Accept someone while one inherits:
   refused, the message names the folder, nothing written.
2. **Accept with an agent.** A requester whose profile declares an agent
   (You, "may act for you"): after Accept, the roster and each folder's
   rules name the member *and* the agent, Can read.
3. **An agent added later.** The member creates a second agent: the
   members table says "They or their agents cannot read membres.ttl, … yet"
   with "Let them read it"; one click, the line goes.
4. **Members accepted before this change.** Their row lists
   `confrontations/` (and any folder created since): "Let them read it"
   finishes it.
5. **The graph.** In claude.ai, the member's agent's connector:
   `graph_query` on the collective answers; the same query from an agent
   nobody declares is refused ("not on the roster").
6. **Remove.** The member and their current agents lose Read on the roster
   and every folder.
7. **Same name, another WebID.** A request from someone whose name gives a
   short name another member holds: the form proposes `name-2` and says
   whose `name` is. Accept: listed as `name-2`.
8. **Refuse with a reason.** Refuse a request with a reason typed. On the
   requester's side (their Collectives tab and the collective's page):
   "Refused", the date and the reason, no longer "pending". "Ask again"
   sends a new request and the refusal is gone from their inbox; the
   collective sees the request again.
9. **Removed, with a reason.** The first click on Remove shows a reason
   field; type one, confirm. The removed member sees "Removed", the date and
   the reason, not "pending"; "Take it out of my profile" leaves and clears
   it.
10. **Markdown preview.** A contribution with a YAML header and a fenced
   diagram (in Pods): the header as fields, links clickable; the diagram as
   one block, its spacing kept, scrolled sideways on a phone; headings and
   paragraphs spaced. Both themes.

## Asking to join without an inbox

An account made in mom-home (no `inbox/`, nothing in the profile
about one) and a collective's invitation link.

1. You: "Your inbox" reads Optional and is folded; with a name set, the
   avatar has no dot.
2. Open the invitation: "Ask to join" can be clicked, and a line says it also
   sets up your inbox. Click it. In Pods, `inbox/` exists (anyone signed in
   can add, only you read) and `profile/card` holds `ldp:inbox` and
   `org:memberOf`.
3. On the collective's side the request says "Has an inbox for the answer".
   Accept it: the answer is in the new member's `inbox/`.
4. An account that already has an inbox: no line beside the button, and its
   `inbox/` and rules are unchanged after asking.
5. An account that declares the collective but has no inbox (pending): "Send
   the request again" sets it up too.
6. A new account sets up a collective: its `profile/card` then names
   `inbox/`, and You shows the inbox as Done.

**Run record, 15 Dec 2026** (backoffice.nicolasdb.eu, the dev copy, build
f8c4891; Nicolas): 2 and 3 passed. The way back too: the collective removes
the member, and the member takes back their request. Steps 1, 4–6 not
recorded in this run.

## Set up a collective · the collective/ layout

Not yet run. On backoffice.nicolasdb.eu, two throwaway accounts with no
`collective.ttl` or `config.ttl`.

1. Collectives shows "Set up a collective on this pod" as a quiet step under
   joining. The short name follows the title until typed, and is said to be
   permanent.
2. Sharing off: title "Test", submit. A line says it is set up; the run card
   appears. In Pods: `collective.ttl`, `inbox/`, `collective/members.ttl`,
   `collective/guide/README.md`, no pipeline folders.
3. Private window: `collective.ttl` and `collective/guide/README.md` open;
   `collective/` and `collective/members.ttl` answer 401.
4. From a second account, open the invitation link, ask to join; accept it
   on the first. The member opens `collective/members.ttl` and is in it.
5. Second throwaway, sharing on, an agent WebID (the form has no
   confronters field: they are designated later). Rules: `snapshots/` agent
   Can edit; `confrontations/`, `actions/`, `briefs/`, `principles/` agent
   Can read; `inbox/` signed-in Append, agent Read.
   `collective/README.md` is there: members open it, a private window gets 401.
6. Cut the network after a few lines, reconnect, open the collective: "Finish
   setting up" writes only what is missing, and no grant on `inbox/` is lost.

## Turn on sharing · a membership-only collective

Not yet run. A throwaway account set up with sharing off, one member
accepted, and one agent made on You (New agent).

1. The collective's tab shows "Turn on sharing" as a quiet step. Opened, it
   says why first, fills in the pod's one agent (or suggests several), and
   says the agent will read every folder members share and write in
   `collective/snapshots/`.
2. Choosing the agent and pressing "Turn on sharing" runs it at once: no
   second confirm, no "Turn it on / Not now". A short line under the button
   says members already accepted get "Let them read it" on their row. Each
   write is listed as it runs, then the tab redraws without the step, with a
   "Shares" column.
3. In Pods: `collective.ttl` holds every line it had, plus
   `sc:feature sc:Sharing`, `sc:agent` and `sc:procedures`. Rules:
   `snapshots/` agent Can edit; `confrontations/`, `actions/`,
   `briefs/`, `principles/` agent Can read; `collective/` and `inbox/`
   keep every grant and add the agent's Read. A private window still opens
   `collective.ttl`.
4. The member's tab now offers sharing; they share a folder. The agent (its
   connector) reads that folder and `collective/members.ttl`.
5. The owner's members list offers "Let them read it" for the new folders.
   Press it: the button is disabled and reads "Granting… 2 of 7" as each
   `.acl` is written (a screen reader hears the count every few steps and
   "Access granted." at the end), then the row redraws without the button.
   Pull the network halfway: the button comes back, with the error under
   the list; pressing it again finishes the rest.
6. As a member, "Share this folder" reads "Sharing… 2 of 4" while it
   writes (a new folder takes more steps), and "Stop sharing" reads
   "Stopping… 1 of 3". On the owner's side, Delete on another message
   reads "Deleting…" until the list redraws.
7. Open the step, then edit `collective.ttl` in Pods, then press "Turn on
   sharing": it says the file changed, and the file holds only your edit.

## Who can access it · a person and their agents

Not yet run. A person whose profile has `acl:delegates` for an agent, both granted on one folder.

1. The ··· menu shows one chip "Name+"; the agent has no chip of its own.
2. The access drawer shows "Name+"; the agent's row (its select, its ✕) shows only once the row is opened.
3. Remove the person's row and save: the agent keeps its own row and chip. An agent granted alone stays its own chip.

## Move to the new layout · then members follow

Not yet run. First on a throwaway old-layout pod, then mom-team, Syntonie,
OpenFab, one at a time.

1. Throwaway: `config.ttl`, `membres.ttl`, `inbox/`, `principles/` with a
   file, one accepted member with an inbox, one without. Its tab → "Move to
   the new layout" → "Move now". Progress lines, then who was told and who
   has no inbox. `config.ttl` holds only
   `<#name> owl:sameAs <collective.ttl#name>`, still public; `membres.ttl`
   is gone; `principles/` is `collective/principles/` with its own rules.
2. As the member: their inbox holds an `as:Move`; Collectives shows "Follow
   the move". Before and after following they are "Member" on the owner's
   screen; after, their profile names `collective.ttl#name` only, and the
   button is gone after a reload. Sharing: `settings/collectives.ttl` names
   the new IRI, same folder, and the collective's inbox has a new
   `as:Announce`.
3. Forged: POST an `as:Move` whose target the old `config.ttl` does not
   forward to. Nothing in the profile changes.
4. HyperScope (`depots/` not empty): the step is disabled and names
   `depots/`.
5. Half-moved: put a describing `config.ttl` back by hand: Collectives offers
   "Finish the move". Leave `membres.ttl` back at the root: the tab offers
   "Finish the move", which removes it and tells the members again.
6. Remove the old address: with one member not yet followed, the tab shows
   "Remove the old address" with their name and no button. After they follow
   and the tab is reloaded, "Remove the old address" → "Remove it".
   `config.ttl` answers 404, the collective loads from `collective.ttl`, and
   the step is gone. An old invitation link with `config.ttl` no longer works.

## Creating a collective · OpenFab on Maps of Making

Not yet run. On the Maps of Making provider, signed in as a new OpenFab
account, following [set up a collective's pod](how-to/set-up-a-collective.md)
with an agent that has the `collectif` skill beside you. Pods there are
subdomains: the address is `https://openfab.pod.mapsofmaking.org/`.

1. **Account and pod.** Create the `openfab` account and pod; sign in to the
   backoffice with it.
2. **Inbox.** You → "Create my inbox": `inbox/` exists, a signed-in stranger
   can Append and not read.
3. **config.ttl.** Upload the template in `sc:`, sharing lines left
   commented (membership only). Make it public; in a private window it
   opens.
4. **Roster.** `membres.ttl` with rules of its own (Only me); an unrelated
   account cannot read it.
5. **The invitation.** The link
   `?collective=https://openfab.pod.mapsofmaking.org/config.ttl` shows the
   collective's welcome to a signed-out person, promising no shared folder.
   **Membership only:** someone asks to join and is accepted; they read the
   roster and nothing else; their collective's tab says it does not collect
   shared folders, with no Share button; the admin's members table has no
   "Shares".
6. **The agent.** Create it from You, then switch sharing on in
   `config.ttl` (`sc:feature sc:Sharing`, `sc:agent` with the address You
   shows); the member from step 5 is now offered to share.
7. **May act for you.** One click on You; the profile declares
   `acl:delegates` the agent.
8. **Pipeline files.** `principles/` filled, the whole of `guide/` public (a
   private window opens `guide/onboarding.md`), the agent's Read on `inbox/`
   set in the raw editor, each shared folder with rules of its own.
9. **The skill, before step 3.** With no `config.ttl` yet, the agent gives
   the creation file's diagnosis, one next step, and a draft `config.ttl`; it
   writes nothing.
10. **The skill, after.** Asked to check, it reads only, reports `config.ttl`
    parsing, the roster refused to it, `sc:agent` equal to its own WebID, and
    ends with one next step.
11. **A newcomer.** Someone with no WebID asks the agent in a channel: it
    gives the invitation address read from `config.ttl` (`schema:url`, if
    written) and one step; it starts no pull.
12. **A member.** The newcomer follows the link, asks to join, is accepted,
    shares a folder: J1 to J4 on this pod.

## Extended profile · a WebID on your own domain

Not yet run (solid-backoffice#26, solid-kit ADR 002 amendment of
2026-11-26). Signed in as a tier-1 WebID, such as
`https://id.openfab.be/profile/card#me` (a static file declaring
`pim:storage <https://openfab.pod.syntonie.be/>`). Do it twice: once with
the profile linking `profile/about.ttl` (`rdfs:seeAlso` and
`foaf:isPrimaryTopicOf`), once on an account whose profile links nothing
and whose pod has no `profile/about.ttl` yet.

1. **You, read.** "Source · …/profile/card" says the file cannot be
   written by apps; a linked `profile/about.ttl` is shown below it with
   its address and "Open in Pods", its lines marked like the profile's.
2. **The inbox step.** Without an inbox: "Create my inbox" (or "Use this
   inbox"). No NetworkError, no "Failed to fetch". In Pods,
   `profile/about.ttl` now holds `ldp:inbox`; the WebID document is
   unchanged.
3. **No extended profile yet.** On the second account, the same step
   creates `profile/about.ttl`. Its access: anyone can read, only you edit
   (Pods → "Who can access it"); in a private window it opens. You shows
   "Link your extended profile" with the two lines; "Copy the two lines"
   copies them. Add them to the WebID document where it is hosted, reload:
   the step is gone and the extended profile is shown as linked.
4. **Name and may act for you.** Change the name; add an agent. Both land
   in `profile/about.ttl`, marked in the source; the new name is the one
   shown, even though the card keeps its own. Remove an agent the card
   itself names (a line added by hand): refused, saying to remove it where
   the file is hosted; nothing is written. Leave a collective the card
   names: the same.
5. **Membership, read by the collective.** Join a collective. Signed in as
   its account, the request shows "Profile says they belong to …" (read
   from `about.ttl`). Before the two lines are added, it says the profile
   does not, and the join's message says why.
6. **Tier 0 unchanged.** As a WebID in its own pod (`…/profile/card#me`
   on the provider), every step still writes `profile/card`, and no
   `profile/about.ttl` appears.

## Inbox in words · other messages (#52)

1. On the admin page, "Other messages" reads as sentences: "<name> accepted you", "<name> moved to <address>", never a full type address. An unknown type reads "A message of type <Name>."
2. Click a message link: it opens in Pods on the message file, signed in, not the provider's "not logged in" page.
3. As a member with a pending Move from a collective, follow it from the collective's page (not from the message): the Move is gone from your inbox afterwards. Other messages stay.
4. Open the pod of a collective on another provider (OpenFab, pod.syntonie.be) from this backoffice (backoffice.nicolasdb.eu). A message reads "<foaf:name of the sender> shared a folder", "<name> accepted you into <collective's foaf:name>", "<name> moved to <collective's foaf:name>": no `…/profile/card#me` addresses. A sender or collective that cannot be read keeps its short address.

## H · Mermaid in the Markdown preview

1. **The plan.** In Pods, open `hyperscope_ndb/tasks/now.md`: the
   flowchart is drawn, subgraphs per project, green and red nodes, dotted
   arrows. At its own size it scrolls both ways inside the card, on a
   phone too.
2. **Fit width, full screen.** Fit width: the whole diagram in the card;
   it stays fitted after Back and into the file again. Full screen: the
   whole screen, fitted or at its own size (scrolls); Escape or the button
   leaves it, and the page underneath is as it was. On an iPhone (no
   Fullscreen API): the diagram covers the app, the button closes it.
   Full screen only: drag moves the diagram, the wheel zooms around the
   pointer, a pinch zooms on a phone; −, Reset, + and the keys `-`, `0`,
   `+` do the same. Leaving full screen resets the view; on the page the
   wheel scrolls the page, not the diagram.
3. **Both themes.** Switch to dark: the diagram stays on its light card,
   every label readable.
4. **Speed.** On the Network tab, Mermaid's chunks load the first time a
   diagram is shown, not when the app opens. Back to the folder and into
   the file again: drawn at once, no flash of source.
5. **A broken diagram.** Edit a copy, break a line of the diagram
   (`A -->`): the preview shows the source with "This diagram could not be
   drawn" and the reason; fix it, the diagram comes back.
6. **Hostile source.** A diagram with `A["<img src=x onerror=alert(1)>"]`
   and `click A "javascript:alert(2)"`: no alert, the label shown as text.
7. **TOML.** A `.toml` file opens as source, Edit works, and a saved file
   keeps its type.

## I · Word files in Pods

Have a real `.docx` with a heading, a nested list, a table and an image
(Xavier's report, or a Google Doc downloaded as Word).

1. **Preview.** Upload it with "Keep the Word file" (the default): it
   opens as a page, headings, lists, table and image shown, with the line
   "A preview…". Network: the converter (`lib-…js`) loads only now.
2. **Keep and copy.** Upload it again under another name with "Keep it,
   and add a Markdown copy": the `.docx`, `<name>.md` and
   `<name>-images/` appear. The copy opens with "Converted from
   <name>.docx on <today>", the header's fields, and its images.
3. **Copy only.** Upload a third name with "Only the Markdown copy": no
   `.docx` on the pod; the note and its images are there.
4. **Refused.** On the first file's page, "Make a Markdown copy" twice:
   the second says `<name>.md` is already there; nothing is overwritten.
5. **Edit the copy.** Edit `<name>.md`: the preview beside the source
   keeps its images.
6. **Google Docs skill.** Open a note written by `gdoc-to-solid-md`: the
   line says "Converted from a Google Doc", linked to it, and its images
   show.
7. **Phone.** The choice at upload is readable and usable on a phone.

## J · Media in Pods

1. **Images.** Upload a JPEG, a WebP and an SVG: each previews; the SVG
   as a picture (an SVG holding `<script>` shows, the script does not run).
2. **PDF.** Open a PDF: the browser's viewer, pages scroll. On an iPhone,
   the first page and Download.
3. **Sound and video.** Upload an MP3 and a short MP4 (under 20 MB): each
   plays in the page. While one plays, wait for a background refresh
   (open the folder in another tab and add a file): playback goes on.
4. **Large.** A video between 20 and 100 MB: opening it shows its type
   and size, no download in the Network tab beyond the headers. "Show
   anyway": private, it is read then plays; made public, it plays at once
   and seeks (Network: requests with `Range`, or one stream).
5. **No preview.** A `.zip`: type and size, nothing downloaded on open;
   Download saves it whole.
6. **Too large to upload.** A file over 100 MB: refused at once with its
   size and the limit, nothing sent.
7. **Progress.** Upload a 50–100 MB video, then three files at once: one
   block, line 1 the queue ("Uploading 2 of 3 · name", a long name cut in
   the middle with its extension kept), line 2 the file being sent (twelve
   cells fill, the percentage and "12.0 MB of 80.0 MB" move, the digits
   steady). The list does not jump while it shows; then it shows the
   files. Network: one PUT per file (plus an OPTIONS), not two.
8. **Reading width.** Open a long Markdown file on a wide screen: the path,
   the buttons, the note and the card form one centred column; the text
   runs about 70 characters to a line in the middle of the card, pictures
   and tables take the card's width. A PDF or a video takes the whole space.
9. **A format this browser lacks.** An H.264 `.mp4` in Fedora's Firefox
   without `libavcodec-freeworld`: "This browser cannot play …" and
   Download, not "the file is corrupt". The same file plays in Chrome.

## Other WebIDs · in the avatar menu

Not yet run. Needs two WebIDs on one provider (A1, A2) and one on another
provider (B1). Sign in once with each, so the browser remembers them.

1. Signed in as A1, open the avatar menu. There is no "Switch WebID"
   button: below "Your name, agent and inbox" A2 and B1 are listed directly
   (not A1), each with name, short address and a ×, then "Another WebID…",
   "Another provider…", "Forget these on this browser", then "Sign out". With
   only A1 remembered (clear the others first): no list and no forget line,
   and no empty or highlighted row where the list would be (hover and Tab
   through the menu).
2. Choose A2. The app ends only its own session and goes to A's sign-in. The
   provider offers its WebID picker with no password (its cookie is still
   valid). Pick A2: you land in the app as A2, and the first screen shows A2's
   pods, not A1's.
3. Choose B1. The app goes to B's sign-in; sign in there. You land as B1.
4. "Another WebID…" goes to the current provider's picker. "Another
   provider…" opens the sign-in screen.
5. Open the menu, press × beside one identity: it leaves the list and
   nothing else happens; when the last one goes, "Forget these…" goes too and
   no blank row is left. Reload: it is still gone. "Forget these on this
   browser" clears the others.
6. "Sign out" still signs out fully and shows the sign-in screen; the list is
   still there after it.
7. In the browser's storage, `backoffice:identities` holds only webId,
   issuer and name for each identity: no token. Nothing on any pod changed.

## Account menu from solid-kit-core 0.3 · silent switch

The menu is now solid-kit-core's `<solid-account>`; run with
the same A1, A2 and B1 as above, each signed in once before. The silent
switch (step 2) needs a Client ID Document (`/id.jsonld`): the image
writes it at start, and CI writes the dev copy's (backoffice.nicolasdb.eu)
into dist/ before copying it.

1. The list remembered before this version is still there (same
   `backoffice:identities` key). The menu looks as before: name, short
   WebID, "Your name, agent and inbox" with "n to do" while steps are left,
   the others, "Another WebID…", "Another provider…", "Sign out". The WebID
   is no longer copied from the menu: You still has it to copy.
2. Signed in as A1, choose B1: no page at B's provider, you land as B1
   (silent switch). Choose A1 back: same, no page.
3. Signed in as A1, choose A2: A's consent page shows its WebID picker
   (same provider: never silent). Pick A2, you land as A2.
4. Sign out at B's provider itself (its own site), then from A1 choose B1:
   B's sign-in page opens once (the silent try was refused), no loop, no
   sign-in screen of the backoffice flashing first.
5. On a tab other than Pods (e.g. `#/c`), reload: you stay on that tab.
6. Tab through the menu and press Escape: it closes, focus back on the avatar.
7. **Core 0.3.1, no silent try that cannot work.** Signed in as A1, choose
   A2 (step 3), then B1, then A1: A's last WebID for this app is A2, so the
   switch goes straight to A's WebID picker. In the network tab, no request
   to A with `prompt=none` before it.
8. **Core 0.3.2, the WebID asked for is preselected.** In step 3 or 7, the
   authorization request carries `login_hint=<A's WebID wanted>`, and A's
   consent page (solid-css-overlay 7.3.0-13 or later, solid-kit ADR 016)
   opens with that WebID already checked: one click to continue.

**Run record, 9 Dec 2026** (backoffice.nicolasdb.eu, the dev copy, against
pod.nicolasdb.eu; solid-kit-core 0.3.2): 2 passed (the switch to another
provider is silent), 7 passed, 8 passed. Steps 1, 3–6 not recorded in this
run. Core 0.3.0's own checks were run the same day in mom-home (its manual
tests, §17): all four passed.

## Sharing, small fixes · live test of 5 Dec 2026

Not yet run. Needs the OpenFab pod's owner, signed in at
backoffice.nicolasdb.eu (not at backoffice.syntonie.be), and a member account.

1. Invitation link: on OpenFab's collective tab the link starts with
   `https://backoffice.syntonie.be/?collective=…`, from the provider's
   `/.well-known/css/provider.json` (`apps.backoffice.url`). Open it
   signed out: it lands on Syntonie's backoffice with the invitation. On a
   provider that names no backoffice, the link uses the current app's address.
2. Member side, "Sharing" picker: it lists no `profile/`, `settings/`,
   `inbox/`, `agents/`, nor `collective/` or anything under it. Your own
   folders are still there.
3. Last option "New folder…": it asks a name under the list, and only
   then: pick another folder and the name goes, pick "New folder…" again
   and what you typed is back; "Share this
   folder" makes the folder (rules of its own: you and your agents) and
   shares it; the collective's inbox gets the announcement. A name with a
   slash, or `inbox`, is refused with a plain line.

## New · what a collective collected lately

Needs a collective that collects shared folders, its connector
having pulled at least one file (`snapshots/sources.ttl`) and solid-pad
having saved a pad (`snapshots/pad/`), and a member account. Check at
1541×751 and on a phone.

1. Open the collective as a member: at the top, "New" with at most three
   items (title, kind, who, "2 h ago"), then "See all". The Collectives tab
   has a dot; its card says "N new".
2. "See all" (`#/c/<address>/new`): every item, newest first, the unseen ones
   with a dot. Opening one shows the collective's copy read only (Pods,
   followed view) and marks it seen; "Original on <nick>'s pod" opens the
   member's file. "Mark all as seen" clears the dots, the pill and the tab's dot.
3. A member who cannot read `snapshots/`: one line, "You cannot read what
   this collective collected.", no error box. Nothing collected yet: "Nothing
   collected yet."
4. Paste `#/c/<address>/new` into a tab already signed in, then reload: it
   lands on the page again. Opened signed out (a private window), it lands
   on the same page after signing in, not on Pods.

**Run record, 18 Dec 2026** (dev copy, build 0bfdff9, Nicolas on
pod.nicolasdb.eu): steps 1 and 2 passed on mom-team (two files, one a
changed copy) and OpenFab (pads); "Mark all as seen" cleared the dots and
pills. A pad's line read "pad · pad · yesterday", fixed in #92. Every click
was slow, which was his network: about 500 ms round trip to any host,
while the pod servers answer in 50 to 120 ms. Not run: step 3, step 4's
signed-out case, and the check at 1541×751 and on a phone.

## Join by name · the instance's directory

Not yet run. Needs `directory` in `/instance.json` and a map that serves
`api/collectives`; a member account and the browser's network panel.

1. Collectives, "Join a collective": load the page and type "vulca" without
   submitting. Nothing goes to the map. Submit: one request, `?q=vulca`, no
   cookie and no Authorization header.
2. The match shows its name, description and host; "Choose" brings up "Join
   Vulca", and nothing is sent until "Ask to join".
3. `https://<the map>/?space=network_vulca` finds the same one. An invitation
   link goes straight to "Join …", with no request to the map.
4. A name nobody has, then the network cut: two different messages, each
   offering the invitation link.
5. Without `directory`: the field asks for an address or a link, as before.

## Saving and reading from solid-kit-core 0.5

Run on 2026-12-29, passed. About ten minutes, on a computer, with your own pod on
https://pod.nicolasdb.eu/. It checks the two parts that now come from the
shared package: saving a file only if nobody changed it, and not downloading
again what has not changed. Everything happens in a folder made for the test.

**1. The right build.** Stop any `npm run dev` still running, start it again,
and open the address it prints. Right-click the page, "View page source", and
search for `app-version`.
Expect: the line ends with `solid-kit-core 0.5.0`.

Result: the running app says solid-kit-core 0.5.0.

**2. A save that goes through.** Sign in with `https://pod.nicolasdb.eu/`. In
**Pods**, press **New folder**, type `core-test`, **Create**. Open
`core-test/`, press **New file**, type `note.md`, **Create**. The editor
opens: add a line, "first line", and press **Save**.
Expect: "Saved note.md.", and "Unsaved changes" goes away.

Result: passed, with a note in My pod instead of the folder.

**3. A save that is refused.** Leave this tab (tab 1) in the editor. Open the
app in a second tab (tab 2; sign in again if it asks), go to `core-test/`,
`note.md`, and press **Edit**.

- In tab 1, add "from tab 1". Do not save.
- In tab 2, add "from tab 2" and press **Save**: "Saved note.md."
- In tab 1, press **Save**.

Expect in tab 1: "Someone changed note.md since you opened it. Nothing was
saved; your text is still here.", with "from tab 1" still in the editor.
Press **Replace my text with theirs**: "from tab 2" is there, so the other
text was not lost. (The message then says "Saved note.md."; this button only
reads the file again.) Press **Close**.

Result: the second save was refused and the text stayed. Choosing between the two
versions without seeing them is risky: issue #98. What the note held after
"Replace my text with theirs" was not written down.

**4. A change to a list the app keeps.** In tab 1, open **My pod**, press
`···` on the `core-test/` row, then **Raw** (it copies the address), and close
the menu. On the left, press **+ Add an address**, paste, **Follow**.
Expect: "Following core-test."
Open `core-test` in that list and press **Favourite**.
Expect: "Added to your favourites.", and the button now says "Remove from
favourites". Reload the page: it still does.

Result: passed: the followed folder and the favourite survive a hard reload.

**5. What has not changed is not downloaded again.** In tab 1, open the
browser's developer tools (F12), **Network** tab, with "Disable cache" not
ticked. Type `following.ttl` in the filter box, and reload the page. Then
click **My pod**, open `core-test/`, and click **My pod** again. Look only at
the lines whose method is GET (ignore OPTIONS).
Expect: after the reload, status **200**; after the clicks, status **304**.
If a line is red and a 200 follows it, write that down: the app still works,
but the provider refuses the question "has it changed?".

Result: passed: 200 after the reload, 304 after the clicks.

**6. A folder is always read in full, so its list is current.** Still in
tab 1, type `core-test/` in the filter box, open `core-test/`, and note the
**Size** and **Last modified** of `note.md`. In tab 2, add a long line to
`note.md` and press **Save**. In tab 1, without reloading, click **My pod**,
then open `core-test/` again.
Expect: the new size and time (the old ones may show for a moment first).
In the Network tab, every GET line for the folder `core-test/` says **200**,
never 304.

Result: every folder line says 200. The new size and time were not written down.

**7. Clean up.** On the left, open `core-test` under **Followed** and press
**Unfollow**: "Unfollowed core-test." Then **My pod**, `···` on `core-test/`,
**Delete…**, and **Delete**: "Deleted core-test/." Close tab 2 and stop
`npm run dev`. If you had never followed anything before, an empty list stays
in `settings/following.ttl`, with a README beside it: leave them.

Result: done.

```
date    : 2026-12-29
browser : not written down
result  : passed, on pod.nicolasdb.eu
```

### What the robot does now

Since 2026-12-29, `npm run test:browser` does steps 1 to 7 in Chromium, on the
built app and a throwaway Community Solid Server on this machine, and CI does
the same on every push. Its folder is `garden` and its note `plans.md`. Beyond
the steps above, it checks what the results did not write down:

- after each save, the pod holds exactly the text typed, earlier lines and
  accented letters included;
- step 3: after the refusal, Save is refused again, pressed at once and pressed
  after typing more; and after "Replace my text with theirs", the editor and the pod hold exactly the
  text saved in tab 2, and tab 1 has written nothing;
- step 5: later reads of `following.ttl`, until the end of step 6 and for at
  least 10 s after the last click, are 304 too;
- step 6: the new size and the new time are the pod's, and differ from the old;
- between steps 6 and 7: at 360, 390 and 411 px wide, the menu under the avatar
  and each `···` menu of the folder open with all they hold inside the window;
- step 7: with a second address in the list, following, favouriting and
  unfollowing the folder leave the other entry as it was, whether that one is a
  favourite or not; every write of the
  list names the version it changes; Delete leaves the rest of the pod as it was;
- step 8, added on 2026-12-31: the server's files are replaced under the open tab
  ([when another version is online](explanation/new-version.md)). A diagram that
  no longer loads gives the message; Reload warns about text not saved; saving
  works; Delete and hand-typed rules are refused and write nothing; after the
  reload, Delete works. Before that, with a slow app server: a click during the
  wait does not change what Save writes, and closing or cancelling writes nothing;
- after each save, follow, favourite, unfollow and delete, the pod itself, read
  apart from the browser;
- after each step, that no error in the page went uncaught.

A failure writes `test/browser/output/failure.md`, with the screenshot. The
first time, install the browser: `npx playwright install chromium --no-shell`.

**What is left for a person**, after a change to sign-in, saving or reading,
a few minutes on the dev copy with a pod on https://pod.nicolasdb.eu/:

1. Sign in, make a folder and a note in it, and save a line.
2. Open the note in two tabs, save in one, then in the other: the second save
   is refused.
3. Follow the folder (its `···` menu, **Copy link**, then **+ Add an address**). With
   the Network tab open, reload, then click **My pod**, the folder, and
   **My pod** again: `following.ttl` answers 200, then 304, with no red line.
4. Unfollow the folder and delete it.

**Why a person still, and what the robot does not cover:**

- The real provider: its version, its own sign-in and consent pages, its
  gateway, its headers and its CORS rules can differ from the throwaway
  server's. Step 3 above is about exactly that.
- Sign-in with a Client ID Document (`/id.jsonld`), which deployed copies have:
  the robot, like `npm run dev`, has none.
- Any browser but Chromium, a real phone, any window but 1541×751 (but for the
  menus, above), the dark and High
  contrast themes, the keyboard alone, a screen reader.
- "Save mine over theirs", and two different people: both tabs are one person's.
- A session that expires, a slow or cut network, a pod with many files.
- Screens that last a moment, such as "Reading this folder…": the messages are
  photographed, those are not.
- Whether a screen reads well, or a choice is safe (issue #98): the robot
  checks what it was told to. That is for a person, and the UX review above.
- Every other section of this page.
