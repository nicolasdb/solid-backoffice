# CLAUDE.md

Guidance for Claude Code working in this repository.

**Read the atlas first:** [solid-kit `docs/atlas.md`](https://github.com/nicolasdb/solid-kit/blob/main/docs/atlas.md).
It owns how this repo relates to the provider, the kit and the apps, and the
ADRs live beside it. This file owns only facts about the backoffice.

## What this repo is

The backoffice: accounts, permissions and membership. Built by copying
`solid-kit` at `b945ab8` (commit `9ed8327` here is the untouched copy), so
the kit's shell, `src/lib/{pod,draft}.ts`, `src/ui/` and
`src/styles/{core,theme,patterns}.css` follow the kit's own `CLAUDE.md`.
Change them here only for a backoffice reason, and carry fixes back to the kit.

Unlike the kit, **ACL code belongs here**: the kit leaves permissions out on
purpose because they are this repo's job.

## Commands

```bash
npm install
npm run dev      # the app at /
npm run verify   # typecheck + tests + audit
npm test
npm run test:pods  # throwaway CSS 7 in memory + a cast of accounts (test/pods/)
npm run test:browser  # a robot in Chromium does the manual test of saving and reading (test/browser/)
npm run review:ux  # a Claude session judges that run's screenshots; `-- --dry-run` starts nothing
make             # deploy targets (TARGET=test for the dev copy, backoffice.nicolasdb.eu)
```

CI (`.github/workflows/ci.yml`) runs `verify`, the build, `test:pods` and `test:browser` on
every push, and deploys the `dev` branch to the dev copy, backoffice.nicolasdb.eu
(`docs/how-to/deploy-the-dev-copy.md`; test.nicolasdb.eu only redirects there).
`claude/*` branches are tried locally first. Production is the image instances
on the Maps of Making and Syntonie servers; CI deploys none of them.

`npm run verify` never covers sign-in or a write to a real pod. Those are in
`docs/manual-tests.md`, and a slice is not done until its section there has
been run live.

`npm run test:pods` starts Community Solid Server 7 on localhost, creates the
cast in `test/pods/cast.ts` through the CSS account API, and runs `src/lib`
unchanged against it (only `authFetch` is swapped for a cast member's
signed-in fetch). The cast follows `docs/how-to/set-up-a-collective.md`; when
one changes, change the other. Never point it at the real provider.

`npm run test:browser` (once: `npx playwright install chromium --no-shell`) builds
the app, signs in on a throwaway server as a person does, and writes
screenshots, or `failure.md`, to `test/browser/output/`. Never use Playwright's
`route` there: it turns off the browser cache the 200/304 checks rely on.

## Architecture

- `src/lib/auth.ts` — no longer a kit copy: it makes the app's one session
  with [solid-kit-core](https://github.com/nicolasdb/solid-kit-core)
  (`createAuth`, kit ADR 015), pinned by its release URL in `package.json`,
  and the WebIDs remembered on this browser (`identities`, key
  `backoffice:identities`). The account menu in `src/shell.ts` is core's
  `<solid-account>`; `src/lib/switch.ts` decides where a choice in it goes.
  Sign-in fixes land in core, with their tests; an update is a version bump
  here.

- `src/config.ts` — what is the app's own (`APP_NAME`, `SESSION_ID`); what
  an instance sets is `/instance.json` (`src/instance.ts`, ADR 011). **No collective is listed in the
  app**: a person sees the collectives their profile's `org:memberOf` links
  lead to, plus an invitation (`?collective=`), a pasted address, or a name
  they look up in the instance's `directory` (`src/lib/directory.ts`: on
  submit only, never at load, never with `authFetch`). The
  collective's IRI is `config.ttl#<name>`, which is also the group IRI, so
  the link from a profile dereferences to its description (`docs/examples/`).
- `src/lib/acl.ts` — WAC, per solid-kit ADR 003: parsed with a real Turtle
  parser, written as hand-written Turtle, conditional writes, and a refusal
  (never a rewrite) when an `.acl` holds something it cannot represent.
  `getAccess` is a write's base (always fresh); `readAccess` is for showing
  (the `.acl`'s location from memory, the document through `read.ts`).
- `src/lib/collective.ts` — ADR 006, member side: config, profile and roster
  parsing, the membership state table, `as:Join` / `as:Announce`. A
  profile is read with the extended documents it links (`rdfs:seeAlso` /
  `foaf:isPrimaryTopicOf`, one level, only inside a `pim:storage` it
  declares), and `updateOwnProfile` writes the WebID document only when its
  GET answers as writable, else the linked extended document, else a new
  `profile/about.ttl` (solid-kit ADR 002 amendment, solid-backoffice#26;
  `docs/explanation/membership.md`).
- `src/lib/admin.ts` — ADR 006, collective side: read the inbox, check each
  requester's profile, accept / refuse / remove (order pinned in
  `src/lib/admin.test.ts`), members from both sides. `src/lib/activity.ts`
  writes every AS message; `src/lib/vocab.ts` holds the namespaces.
- `src/admin.ts` — the collective you run, its own tab over `lib/admin.ts`:
  requests beside a members table, other messages, the invitation link,
  and "Turn on sharing" for a membership-only collective
  (`src/lib/sharing-setup.ts`: the agent's folders through `setupPlan`,
  then `collective.ttl` last with `If-Match`).
- `src/lib/sharing.ts` — sharing the folder a member picked with a
  collective's agent (slice G): adds to the folder's rules, never replaces
  them (the agent Can read, your `acl:delegates` Can edit); stopping asks
  what the rules become (`stopPlan`: keep the rest, follow the folder
  above, only you and your agents) (`docs/explanation/sharing.md`). Copies
  of inherited rules start from `followedBy` (`src/lib/files.ts`): only
  what a folder passes on with `acl:default`. `src/lib/shared-folders.ts` keeps the
  choice in `settings/collectives.ttl` (you and your agents only);
  `src/lib/settings.ts` writes `settings/README.md`.
- `src/lib/css-account.ts` — **provider-specific**: account, password login
  and pod through the CSS account API (J1). Shown only when
  `signupProvider` is set (`/instance.json`, `src/instance.ts`). `test/pods/` creates its whole cast with it.
- `src/signup.ts` — the screen before sign-in: sign in, or create an account
  (invitation → create first), inside the landing of `src/welcome.ts`
  (generic words, or the invited collective's from its public `config.ttl`,
  read before sign-in). An open link waiting (`?open=`, no invitation) puts
  the form first, with no account to create. `src/invite.ts` carries the invitation (`?collective=`), a `#/c/…` or `#/c/…/new` link opened before sign-in, an open link
  (`?open=`, landing in Pods or on the followed view) and the new
  account's name across the provider's sign-in page;
  `src/lib/newcomer.ts` writes that name and the inbox on the first home
  screen.
- `src/onboarding.ts` — signed in: reads the pods (`load`: the collective
  you run via `findRunCollective`, your profile, your collectives) on every
  render (a tab switch draws from the last load first), then shows the
  screen the hash names (`src/router.ts`) inside `src/shell.ts` (tabs on
  top, a bottom bar on a phone; the avatar opens You). `#/` lands on Pods,
  or on Collectives while an invitation waits. Tabs: Pods, then
  Collectives (`src/collectives.ts`: the one you run, the ones you belong
  to, joining); one collective opens inside it as `src/member.ts`
  (sharing, leaving, its members and agent) or `src/admin.ts` (the one you
  run). `src/news-view.ts` draws what one collected lately (`src/lib/news.ts`,
  read in `load` for a member or the one you run, when it collects shared
  folders): three unseen at the top of it, all at `#/c/<address>/new`, a
  pill on its card and a dot on the tab; "seen" stays in this browser. `src/you.ts` is You (name, inbox, may act for you, your agents on our
  provider, and `profile/card` read only with the steps' lines marked,
  the extended profile below it, and the two lines to add when the profile
  cannot be written and does not link it). `src/steps.ts` holds the pieces they
  share. No role, progress or tab state is stored.
- `src/places.ts` — Pods (slice C, the tab once called Places): your pod
  as a file explorer, built as an iceberg (list → `···` menu → access
  drawer → technical rules; columns kept in localStorage), mounted
  into its own frame by `onboarding.ts` (`#/p/<path>`, `#/f`), with its
  own memory of listings, rules and files (ADR 007), forgotten at
  sign-out. `src/lib/files.ts` lists folders, reads files (headers first: a
  file with no preview, or too large for one, is not downloaded), uploads
  with progress (`src/lib/upload.ts`: the session signs, an XHR sends) and finds which
  rules apply (`effectiveAccess`); `src/ui/markdown.ts` renders a pod's
  Markdown through DOMPurify, never raw; `src/ui/mermaid.ts` draws its
  ```` ```mermaid ```` blocks (loaded on demand, strict, SVG sanitized), and
  `src/ui/pictures.ts` its relative images (read with your WebID).
  `src/lib/word.ts` (slice I) shows a `.docx` as a page and writes its
  Markdown copy beside it (`<name>.md`, `<name>-images/`), never over
  anything; mammoth and Turndown load on demand. `src/access-panel.ts` is its
  "Who can access it" panel (C2), the same for folders and files (Only me,
  Inherit from parent, Anyone with the link, named people): a draft saved
  in one conditional write,
  chips that fill in one WebID each. `src/editor.ts` edits text files
  (C3): Preview first, saves with `If-Match`, unsaved text in memory only.
  `src/lib/move.ts` (C4) moves, renames and deletes, contents and rules
  included: copy, check, then delete (order pinned in `move.test.ts`);
  `src/item-actions.ts` is its part of the `···` menu, which also copies
  the item's own address ("Copy link"); `src/who-opens.ts` words who can open
  it from the access panel's own `loadDraft`, read at the press, and says it
  cannot tell rather than guess. `src/lib/following.ts`
  (C5) keeps what you follow in `settings/following.ttl`, so the list
  (`src/following-view.ts`) reads nothing from other pods.
  `src/raw-rules.ts` (C6) edits an item's own `.acl` by hand, desktop only:
  two taps, refused unless it parses and you keep Read and Control.
- `src/lib/still-open.ts` — after a save that took access away on a folder:
  what inside, with rules of its own, still lets those readers in (reads only,
  500 items or 30 s; anything not read or understood makes it "not complete",
  never "nothing"). `src/still-open-view.ts` is its one message, in Pods and
  on a collective's page after Stop sharing, kept until dismissed.
- `src/lib/agents.ts` — **provider-specific** (slice D): the account
  session (the provider's cookie; a password session exists for
  `test/pods/` only, the app never asks for one), agents at
  `profile/<name>#me` (four writes, undone on failure), folder grants, the
  connector's `/onboard/` mint, grants and revoke, delete in order
  (connector, rules, profile, unlink, retire). `src/agents-view.ts` draws it
  on You for everyone, offered when the WebID's issuer lists `account` in
  its descriptor and this app is on the issuer's site
  (`src/lib/provider.ts`, solid-kit ADR 010), and forgets it all at
  sign-out. `src/lib/provider.ts` also gives the server's pod layout, for
  the addresses the landing and sign-up show.
- `src/version.ts` — an open tab notices that the server serves other files
  than the ones it runs, and asks for a reload, never doing it by itself
  (`docs/explanation/new-version.md`). `run` in `src/bind.ts`, the access
  panel, the technical rules, the `···` menu and every Undo of such a change
  run their writes inside its `change()`; an action that changes no rules, moves
  nothing and deletes nothing passes `ANY_VERSION`.
- `src/ui/address.ts` — addresses on screen without your provider's host
  (`…/neil/profile/card#me`). A whole WebID is copied with a click on the
  members lists (`copyable` in `src/steps.ts`, like the invitation link);
  the people screen is D's.
- `src/lib/read.ts` — display reads with an in-memory ETag cache
  (`If-None-Match`, 304 hands back the kept body with the current headers;
  folders are never kept); writes never use it. Forgotten at sign-out, with
  the last load. It and `src/lib/conditional.ts` (saves with `If-Match`,
  refused without an ETag) are thin files over solid-kit-core, like `auth.ts`:
  fixes land in core.
- `src/ui/theme.ts` — the kit's theme button, in the top bar and the
  landing's nav: Light (the default) → Dark → Same as this device, kept in
  localStorage under the kit's key, never on a pod. `index.html`'s first-paint
  script resolves "same as this device" (dark, High contrast or light) and
  follows it; it also carries over the old `backoffice:theme` once. Wired once
  on `#app` in `src/main.ts`, never per render.
- `src/styles/` — the kit's `core.css`, `theme.css`, `patterns.css`,
  `editorial.css` (the landing, `.hint`, the brand, the icon button) and
  `fonts.css` (Newsreader, Commit Mono), unchanged. `backoffice.css` holds
  only what is the backoffice's own: the shell and its tabs, `.ladder`, Pods.
  Pods uses the kit's `renderProgress` for uploads and `.prose.prose-card`
  for a document opened; the file view's column (`.places-file`) is its own.
  Help under a field and the line under a form are `.hint`, never `.meta`.

**Starting a session: read `docs/slices.md` first** ("Where we are" and the
next tasks), then `docs/journeys.md`. No plan lives anywhere else.

## Documentation

`docs/` follows Diátaxis (index: `docs/README.md`): tutorials, how-to,
reference, explanation, each fact in one place. `docs/faq.md` holds only
questions with a one-line answer and a link to the page that owns it; never
put an answer there that exists nowhere else. `templates/collective/` is not
docs: it is what a collective copies onto its pod (`config.ttl`,
`membres.ttl`, `guide/` in French for its members, with answers of its own),
and its `config.ttl` is parsed by `src/lib/collective.test.ts`. Anything about the collective's
agent, snapshots or the protocol belongs in solid-kit's ADRs, not here.

## Rules that are easy to break

- **Membership grants nothing** (ADR 006 §2). Never put a group in an ACL;
  ACP ignores it silently. Every grant names one WebID.
- **Membership state is computed, never stored.** An unreadable roster means
  "unknown" or "pending", never "refused": applicants cannot read it.
- **Order of writes is part of the design.** Declare in the profile before
  sending the request; create and open the inbox before advertising it; grant
  before announcing. Tests in `src/onboarding.test.ts` pin each order. A move
  copies (own rules before content), checks, then deletes
  (`src/lib/move.test.ts`).
- **Everything the backoffice writes is on the signed-in user's pod**, except
  messages POSTed to an inbox (pocpod0 BP-6, single writer).
- **Provider-specific features** (CSS account API, minting, access logs) go in
  their own module and are **detected, not listed** (solid-kit ADR 010): offered
  when the issuer's `/.well-known/css/provider.json` lists them and the app is
  on the issuer's site; otherwise shown with what they would do and why not
  here, never a fake button. Endpoints are called on the issuer's own origin
  only. No password field for a provider's account inside the app. Everything
  else must work against any Solid server.
