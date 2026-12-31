# Changelog

Versions follow `package.json`. A tag `v<version>` publishes the image
`ghcr.io/nicolasdb/solid-backoffice:<version>` (`.github/workflows/ci.yml`);
an instance pins it in `instance-template/.env`.

## 0.8.0 — not released yet

- **Closing a folder now says what inside is still open.** Taking "Anyone with
  the link", a person or an agent off a folder, or off your pod itself, does not
  reach the items inside that have rules of their own. After such a save, and
  after "Stop sharing", a message names the items that still let those readers in
  and who they are; each name opens its access. It changes no rule. When not
  everything inside could be checked, it says so.
- **A tab left open says when another version is online**, at the top of the
  page, with a Reload button. It never reloads by itself, and warns before
  a reload would lose text you have not saved. Until you reload, saving a text
  still works, but changing who can access something, sharing, moving and
  deleting are refused, with the reason. A diagram or a Word file that the old
  version can no longer load gives this message, not "Failed to fetch
  dynamically imported module". This starts with tabs opened on this version:
  a tab still open on 0.6.3, or any version before this one, cannot be told.
  Reload it once by hand.
- **Files inside a folder could be opened to everyone by a change to the folder's
  rules.** A rule can cover a folder without what is inside it: a pod's own
  public address is like that, and so are rules some other apps write. Every
  save wrote such rules again as covering everything inside. So stopping a
  share, its Undo, sharing, moving the folder, or naming one more person in
  "Who can access it" could let anyone read closed files. Rules now keep what
  they covered. If you changed who can access your pod itself, or a folder like
  this, with an earlier version, check it in "Who can access it".
- **Undo after "Stop sharing"** refuses, and says why, when the folder's rules
  changed since. It put back everything as it was, and so let back in someone
  you had removed in the meantime.
- **Stop sharing** no longer offers "Follow the folder above again" when that
  would let in someone new or leave you out, and says why. "Inherit from
  parent" is not offered either when it would leave you out.
- **Sharing, accepting a member and an agent's folders** give exactly what they
  say on what is inside the folder. An agent that could add to the folder itself
  could, once shared with, add to everything in it; and someone who could read
  only the folder itself still could not open its files.
- **Who can access it** and the "Stop sharing" question name who reaches a folder
  but not what is inside it. The question said anyone could read a folder whose
  files are closed.
- **Stop sharing** said it had worked, and changed nothing, when the server sent
  the folder's rules without a version tag (ETag). It now refuses and says why:
  without the tag, saving could erase someone else's change. "Inherit from
  parent" and the technical rules already refused in that case, but gave another
  reason. An Undo that fails now says so.
- **Technical rules**: your own rule now needs Read as well as Control. Without
  Read, the rules were saved, but the app could not open them again.
- **Technical rules**: Save is refused when your own WebID, the item's address,
  or another part of your rule is written in quotes. The check said "You keep
  Control", but the server then refused you. The check now says how to write
  the rule. Text that is not plain Turtle is refused too.
- **Who can access it**: an address written in quotes in hand-made rules lets
  nobody in, but was shown as a person, or as "Anyone with the link". Saving
  any change then really gave them access. Such rules are now left alone, like
  the others the panel does not understand.
- **Who can access it** takes a WebID typed without `https://`
  ("pod.example/ines/profile/card#me"). Nothing else is guessed: a name, an
  email address or another kind of address is still refused.
- **Sharing with a collective**: the name of the new folder is asked only when
  "New folder…" is picked. It was always on screen, and could be taken for a
  comment. Other parts of the app that should have been hidden now are: the
  agents under a person's name until you open them, the "Stop sharing" button
  while its question is open, the agent choices of the collective setup, and
  members that do not match a search, on a phone.
- **One "Copy link"** in an item's `···` menu, in place of "Link" and "Raw": it
  copies the address of the file or folder itself. A browser opens it only if
  it is public; someone you shared it with pastes it into "+ Add an address".
  Links to the backoffice (`?open=`) that were already sent keep opening.
- **A copy that fails says so**, on every copy button, and shows what to copy
  by hand until you dismiss it. A click on the address selects it alone.
- **On a phone, a long folder name no longer widens the page** of a collective
  you can share with, or Pods. Messages, such as the one above, were off the
  screen there.
- **"Copy link" says who can open it**: only you, you and the people or agents
  in the rules, a number when there are more than three, anyone signed in, or
  anyone with the link. A web address in the rules is taken as written, so a
  mistyped WebID is still named. The rules are read when you press; when the
  app does not understand them, or may not read them, it says it cannot tell.
  Beside it,
  "Add a person" and "Make it public" open the access panel (nothing changes
  before Save, and the panel now says what public means), and "Copy a message
  to send" gives the item's name, your name, the link and how to open it.
- **Signing in to open something shared with you** (`?open=`): the form comes
  first and says so, with "Continue with" this backoffice's own server or
  another server's address to type. It no longer offers to create an account.
  An invitation to a collective is unchanged.
- **An address your account may not open** says so, the same way whether it is
  forbidden or missing, and offers to sign in with another account, with the
  address kept (the sign-in page then says that the server may suggest the
  account just used). "Follow it" is not offered there, and "It stays in your
  list" is said only when it is in your list. An `?open=` that is not an
  address no longer leaves an empty page after sign-in: the backoffice opens
  as usual.
- **A folder's list is always current.** A file edited elsewhere could keep its
  old size and date in the list. Folders are now read in full each time.
- **A save is refused when the server gives no version tag** (ETag), instead of
  overwriting whatever is there. Not expected on our servers.
- Saving and reading now come from solid-kit-core 0.5.0 (#99).
- **On a phone, the menu under your avatar** opened partly outside the screen, on
  the left, where nothing could scroll to it: the avatar sat in the middle of the
  header. It is back at the right end, and the whole menu shows.

## 0.7.0 — 2026-12-23

- **Joining a collective by its name.** "Join a collective" also takes a name
  ("vulca") or a link to its place on the map
  (`https://mapsofmaking.org/?space=network_vulca`): the map answers with the
  matches, name, description and host, and choosing one goes on as a pasted
  address does; asking to join stays a click of its own. The map is asked on
  submit only, and gets the typed text without credentials. An invitation
  link or an address is never sent to it.
- **Instance**: `instance.json` takes an optional `directory`, the base address
  of the map that answers (`"https://mapsofmaking.org/"`; it must serve
  `api/collectives`). Without it nothing changes: a link or an address only.
  Bump the pinned version, and add `directory` to turn the search on.

## 0.6.3 — 2026-12-18

- **Collectives → New shows what a collective collected lately.** Three
  unseen items at the top of a collective's page, "See all" at
  `#/c/<address>/new` (newest first, "Mark all as seen"), a pill on its card
  and a dot on the tab. It reads `snapshots/sources.ttl` and
  `snapshots/pad/`; "seen" stays in this browser, and a new browser shows the
  last 7 days. Read only. A pad is one line (no history or author).
- **A link to a collective survives signing in.** A `#/c/<address>` or
  `#/c/<address>/new` link opened signed out used to land on Pods after
  sign-in (the provider's redirect drops the fragment). It is now kept for
  that tab and taken once; an invitation or an open link still comes first.

- **Followed tells apart folders with the same name.** The side list's
  second line, "read with your WebID" on every entry, now names the pod
  each address is on ("openfab", "mom-team", "your pod"), and so does the
  phone's place picker (#82).
- **Instance**: bump the pinned version. Nothing to migrate.

## 0.6.2 — 2026-12-18

- **Following an address with a space in it no longer breaks the list.**
  The address was written raw into `settings/following.ttl`, which made the
  file unreadable: every later follow failed with 'Unexpected "<https://…"
  on line 20'. Addresses are now kept encoded (`test%20folder/`), and a
  list written before is read again and saved fixed at the next change.
- **A list of followed addresses that cannot be read says so**
  (solid-backoffice#81). It showed as an empty sidebar, as if every address
  had been removed. The sidebar now says "cannot be read now", Followed
  names `settings/following.ttl` and the line with the mistake, links to
  the file, and offers no follow until it reads again. Nothing ever wrote
  over such a list: every change parses it first, and stops there.
- **A pod sign-in that has ended says so** when an agent is created or
  changed ("reload the page to sign in again"), instead of a bare 401.

## 0.6.1 — 2026-12-15

- **Asking to join sets up your inbox.** Without one, "Ask to join" was
  greyed out until you made it on You. The same click now creates it, opens
  it to messages and names it in your profile, before declaring the
  membership and sending the request; if it cannot be made, nothing is
  sent. "Send the request again" does the same. On You the inbox is
  optional and no longer counts as a step to do.
- **Setting up a collective names its inbox in the account's profile**, unless
  the profile already names one.
- **solid-kit-core 0.3.2.** Switching to another WebID at a provider that
  last gave another one goes straight to its page instead of a silent try
  that came back to fall back (0.3.1). The WebID asked for goes along as
  `login_hint`: our pod servers' page will preselect it (solid-kit ADR 016).
- **Which build a page is** (#68): every page carries
  `<meta name="app-version">`, e.g. "solid-backoffice 0.6.0 · 50a9a12 ·
  solid-kit-core 0.3.2" (the commit only when the build had one: not in the
  image). `curl -s <address> | grep app-version`.
- **Instance**: bump the pinned version. Nothing to migrate.

## 0.6.0 — 2026-12-09

Sign-in and the account menu come from solid-kit-core 0.3.0 (solid-kit
ADR 015) instead of the kit's copied files.

- **Silent switch.** Choosing a remembered WebID on another provider signs
  in with no page when that provider still knows you; on the same provider,
  its WebID picker as before. A refused silent try falls back to a normal
  sign-in, once.
- **The avatar menu is `<solid-account>`**, the element that began as this
  menu: same look and same remembered list (`backoffice:identities`). The
  WebID is copied from You, no longer from the menu.
- **Instance**: bump the pinned version. Nothing to migrate.

## 0.5.5 — 2026-12-05

- **Progress on slow actions** (#62): the button reads "Sharing… n of m"
  (share a folder), "Stopping… n of 3" (stop sharing), "Granting… n of m"
  (let them read it), "Deleting…" (an inbox message), so nobody leaves
  mid-way. Screen readers hear every fifth step and the last.
- **Instance**: bump the pinned version. Nothing to migrate.

## 0.5.4 — 2026-12-05

- **Turn on sharing** (#59, #60). A membership-only collective gets its
  working folders and its agent's reading in one click: open the step,
  choose the agent, press the button. Progress lines show as it runs.
- **Let them read it** shows "Granting… n of m" and writes up to four
  folders at once, never the same `.acl` twice at once (#60).
- **Folder picker** (#60): never offers protected paths, `collective/` or
  `agents/`; a last option "New folder…" makes it when shared.
- **Invitation link** uses the collective's own provider's backoffice
  (`apps.backoffice.url` in `provider.json`), else this app (#60).
- **Inbox messages in words** (#58, #60): who did what, by name; links
  open the message in Pods; a Move is cleared after "Follow the move".
- **Instance**: bump the pinned version. Nothing to migrate.

## 0.5.3 — 2026-12-05

- **Switch WebID** (#55, #56). The account menu lists the other identities
  signed in on this browser (WebID, provider and name only, in
  localStorage; each can be forgotten). Choosing one ends only the app's
  session, so the provider offers its WebID picker without a password while
  its cookie lasts. "Another WebID…" and "Another provider…" too.
- **Who can access it: "name+"** (#53). A person shows as one chip; "+" when
  their agents are granted too, listed when the row is opened.
- **`collective/README.md`** (#53), written at set-up and on a move: what
  each folder holds and who reads it.
- **The set-up form no longer asks for confronters** (#54); they come later.
- **Instance**: bump the pinned version. Nothing to migrate.

## 0.5.2 — 2026-12-05

- **Remove the old address** (#50). After a move, the admin page offers to
  delete `config.ttl`, the forwarding note, once every member's profile uses
  the new address; until then it names who still uses the old one. The note
  is read again first and deleted only if it is still just that line.
- **Instance**: bump the pinned version. Nothing to migrate.

## 0.5.1 — 2026-12-05

- **Members can read the roster in the `collective/` layout** (#48). The
  members list read only `members.ttl`'s own rules, so every member showed
  "Cannot read the roster yet" and "Let them read it" did nothing. It now
  reads the rules of `collective/`, which `members.ttl` follows.
- **The set-up form suggests the pod's agents** (#48), from `profile/`: the
  only one is filled in, several are offered, and the hint says where to
  create one (You, New agent).
- The sharing lines say "the collective's description", not `config.ttl`.
- **Instance**: bump the pinned version. Nothing to migrate.

## 0.5.0 — 2026-12-04

The collective's new layout is written, not only read (solid-kit ADR 006
§10): set one up, move an old one, and members follow.

- **Set up a collective** (#44). An account that runs none gets a quiet
  step on Collectives: a name, a slogan, a description, and whether members
  share a folder with the collective's agent (then its WebID and the
  confronters'). It writes `inbox/`, `collective/` with its roster and
  public `guide/`, the agent's folders when sharing is on, then
  `collective.ttl`, each folder's rules before anything goes in it. A
  half-done set-up is offered to finish; a re-run leaves what is there.
- **Move to the new layout** (#46). A collective still on `config.ttl`
  gets "Move to the new layout": the files move under `collective/`, the
  roster is rewritten, `config.ttl` becomes the forwarding note, and every
  member is told with an `as:Move`. A move that stopped half-way is
  offered to finish.
- **Members follow** (#45). A collective read through a forwarding note
  shows "Follow the move": the member's profile and shared folders switch
  to the new IRI, and the collective is told again when a folder is shared.
- **`?start=` is dropped at start-up** (#43), before the session restore.
- **Instance**: bump the pinned version. Nothing to migrate.

## 0.4.0 — 2026-12-04

The collective's new layout is read beside the old one (solid-kit ADR 006
§10, proposed), and one click less to sign up.

- **`collective.ttl` is read beside `config.ttl`** (#40). The collective an
  account runs is found by `collective.ttl`, then `config.ttl`, at its pod
  root; both describing a collective is refused, with the line to keep. A
  `config.ttl` holding only `<#name> owl:sameAs <collective.ttl#name>` is
  the forwarding note a move leaves: followed once, never a chain. A member
  whose profile still names the old IRI is still a member. In the
  `collective/` layout, accepting a member grants Read on `collective/`
  and the folders with rules of their own. `collective.ttl`, `collective/`
  and its roster cannot be moved or deleted from Pods. Nothing is written in
  the new layout yet: the set-up step comes next.
- **`?start=signup` opens the sign-up form directly** (#39). The pod
  server's "Start here" (solid-css-overlay 7.3.0-11) carries it; the
  parameter is removed from the address once read.
- **Docs: an admin handover happens at the provider** (#22): a login added,
  the old one deleted.
- **Instance**: bump the pinned version. Nothing to migrate.

## 0.3.3 — 2026-11-28

- **A request says what accepting gives its agents**: "Agents: none" with
  an empty dot read like something missing, though agents are no condition.
  It is now a plain line: "No agent acts for them.", or "Their agent reads
  the roster too once accepted: …", since accepting grants it Read. Each
  agent shows by its name (`intern-agent`), the whole WebID one click away
  to copy, so two long addresses no longer squeeze the line.

## 0.3.2 — 2026-11-27

- **A WebID on your own domain works with every profile step** (#26,
  solid-kit ADR 002 amendment of 2026-11-26). Such a profile is a static
  file no app can write, so "Use this inbox", the name, "May act for you"
  and joining ended in a NetworkError. Each step now writes the profile
  only when its server says it may (`WAC-Allow` / `Allow`), else the
  extended profile it links in your pod, else a new `profile/about.ttl`
  (public read, you edit), and You shows the two lines to add to your
  profile, with a copy button.
- **Profiles are read with their extended profile**: the documents linked
  with `rdfs:seeAlso` or `foaf:isPrimaryTopicOf`, one level, only inside a
  `pim:storage` the profile declares. A collective checking a request, the
  members table and the agents found for a member count a membership or a
  delegation written only there. You shows the extended profile under the
  profile, with its address.

## 0.3.1 — 2026-11-24

- **Sign-up: the passphrase toggle is an eye inside the field** (#23). The
  "Show passphrase" button at the bottom of the form was easy to miss; the
  eye sits in the first passphrase field, shows or hides both, and says
  "Show passphrase" / "Hide passphrase" to screen readers.

## 0.3.0 — 2026-11-18

Collectives without an agent, and the `sc:` vocabulary (solid-kit ADR 006
§7, amended). Everything an instance had keeps working.

- **A collective can be membership only**: no agent, nothing shared. Only
  `sc:feature sc:Sharing` needs an agent (`sc:agent`); without it the app
  offers no sharing and shows no "Shares", and accepting a member grants
  Read on the roster (`membres.ttl`) alone.
- **`sc:` is read beside `hs:`, and written for new data**
  (`https://w3id.org/solid-collective/vocab#`; `hs:bundleFolder` is now
  `sc:suggestedFolder`). A `config.ttl` in `hs:` is read exactly as before;
  a term present in both is refused. `settings/collectives.ttl` and
  `settings/following.ttl` are read in both and rewritten in `sc:` on their
  next save.
- **The collective template starts membership only and in `sc:`**; the
  set-up how-to is rewritten in two halves (membership, then the pipeline),
  `guide/` is public, and step 9 gives the agent Read on `membres.ttl`.
  `schema:url` is documented as the invitation address.
- **Instance**: bump the pinned version. Nothing to migrate: an existing
  `hs:` `config.ttl` keeps working, and its owner may move to `sc:` by hand
  (ADR 006 §7).
- **Not yet run live.** `npm run verify` and `npm run test:pods` pass; the
  manual section "Creating a collective · OpenFab on Maps of Making"
  (`docs/manual-tests.md`) is still to run, on this image.

## 0.2.1 — 2026-10-24

- **The descriptor is read fresh** (`cache: "no-cache"`, one small request
  per server and page load; pod reads are unchanged): CSS serves it with
  `max-age=86400`, so a connector turned on today stayed invisible for a day.
- A server with no connector says so on each card ("No AI can be connected
  on this server"), not "unknown".

## 0.2.0 — 2026-10-24

Agents on every instance (solid-kit ADR 010, part A of
`docs/brief-agents-every-instance.md`).

- **Detect, don't list**: the agents section reads the WebID's issuer's
  `/.well-known/css/provider.json` (`src/lib/provider.ts`) and is offered
  when it lists `account` and this app is on the issuer's site. `onProvider`
  and its prefix test are gone.
- **Shown, not hidden**: without the descriptor, "Your provider does not
  offer agents. Servers running solid-css-overlay do."; across sites, where
  agents are managed, with a link. A server with no `onboard`: agents, and
  no Connect to AI.
- **No password in the app**: the unlock form is gone. A lapsed account
  session links to the provider's own page, then "read again".
- **Client ID Document at sign-in**: the login uses this deploy's
  `/id.jsonld` when it is the origin's own, so the consent page names where
  the app runs. Without it (dev server, an older deploy), dynamic
  registration as before.
- **Pod addresses in the server's layout** on the landing and sign-up:
  `amina.pod.mapsofmaking.org`, not `pod.mapsofmaking.org/amina/`.

## 0.1.0 — 2026-10-24

The first image (solid-kit ADR 011): one backoffice for every instance.

- **`Dockerfile`**: the static build behind nginx, in the Solid Kit look.
- **`/instance.json`** read at boot (`src/instance.ts`): `defaultIdentifier`,
  `signupProvider`, `uploadLimits`, which were compiled into
  `src/config.ts`. Absent or malformed, pod.nicolasdb.eu's values hold.
- **`/skin.css`** loaded after the kit's theme in every page, with its fonts
  at `/fonts/skin/`. Absent, a 404 and the kit's look.
- **`/id.jsonld`**, the Client ID Document, written at start from
  `PUBLIC_URL`. The app does not log in with it yet (part A of
  `docs/brief-agents-every-instance.md`).
- **`instance-template/`**: compose, `.env.example`, `Caddyfile.tmpl`.
- A reload keeps the place it was on (PR #11).
