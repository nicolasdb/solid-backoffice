/**
 * The robot browser: docs/manual-tests.md, "Saving and reading from
 * solid-kit-core 0.5", steps 1 to 7, as one person in one browser.
 *
 * It acts as a person does: visible buttons and labels, real typing, two tabs.
 * It never writes to the pod itself; it reads the pod, signed in apart from the
 * browser, to confirm what a screen claims. Each check compares with what was
 * there before the action, so nothing already on screen can satisfy it. What
 * the note should hold is worked out from what was typed, never read back from
 * the pod or from the editor after a save: a save that damages the note damages
 * both the same way.
 *
 * The folder and the note are an ordinary person's, not the manual's
 * `core-test`: the same screenshots go to a reviewer who must not see a test
 * (test/browser/review/).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { Parser } from "n3";
import { createPerson, credentialsOf, signIn } from "../pods/accounts";
import { startServer } from "../pods/server";
import { OUTPUT, Run, type Check } from "./run";
import { buildApp, freePort, openBrowser, serveApp, setTrap, swapVersion } from "./stage";
import { Watch } from "./watch";

const PERSON = "nora";
const FOLDER = "garden";
const NOTE = "plans.md";
// Accents on purpose, the first in every save: characters damaged on the way would show.
const FIRST = "Order the tomato and jalapeño seeds before the end of January.";
const TAB_1 = "Ask Zoé if I can borrow the wheelbarrow.";
/** Typed in tab 1 after the refusal, never saved. */
const TAB_1_MORE = "And the long ladder.";
const TAB_2 = "Buy two bags of compost on Saturday.";
/** How long after step 5's last click the followed list is still watched. */
const LOOK = 10_000;
const LONG =
  "The bed along the wall gets sun until four, so the beans can go there this year, with the lettuce in front where it stays a little cooler.";

/** Undone last first, whatever happened, a time limit included. */
const cleanup: (() => Promise<unknown>)[] = [];
test.afterEach(async () => {
  for (const undo of cleanup.splice(0).reverse()) await undo().catch(() => {});
});

const button = (where: Page | Locator, name: string) => where.getByRole("button", { name, exact: true });
const crumbs = (page: Page) => page.getByRole("navigation", { name: "Path" });
const side = (page: Page) => page.getByRole("navigation", { name: "Pods" });
const editor = (page: Page) => page.getByRole("textbox", { name: "Source" });
const row = (page: Page, name: string) => page.getByRole("row").filter({ has: page.getByRole("link", { name, exact: true }) });

/** Presses, and waits for a message that was not there before, even one with the same words. */
async function pressForMessage(page: Page, press: Locator, message: string): Promise<void> {
  const toast = page.locator(".toast");
  const before = await toast.elementHandles();
  await press.click();
  await expect
    .poll(async () => {
      const [now] = await toast.elementHandles();
      if (!now) return "(no message)";
      for (const old of before) if (await now.evaluate((el, was) => el === was, old)) return "(only the message from before)";
      return now.evaluate((el) => (el as Element).querySelector(".toast-message")?.textContent ?? "");
    }, { message: "the new message at the bottom of the window", intervals: [50, 100, 250] })
    .toBe(message);
}

/**
 * Closes the message, once photographed. The robot is faster than the 8 s a
 * message stays: left there, "Saved" would still show beside a later refusal,
 * which nobody working at a person's pace would see.
 */
async function closeMessage(page: Page): Promise<void> {
  await button(page.locator(".toast"), "Dismiss").click();
  await expect(page.locator(".toast")).toHaveCount(0);
}

/**
 * Clicks into the text, which must be `text`, goes to its end, and types a
 * line below. Returns the whole text the editor then holds: what a save must
 * put on the pod, every earlier line included.
 */
async function addLine(page: Page, text: string, line: string): Promise<string> {
  await expect(editor(page)).toHaveValue(text);
  await editor(page).click();
  await page.keyboard.press("Control+End");
  if (!text.endsWith("\n")) await page.keyboard.press("Enter");
  await page.keyboard.type(line);
  const typed = `${text}${text.endsWith("\n") ? "" : "\n"}${line}`;
  await expect(editor(page)).toHaveValue(typed);
  return typed;
}

test("saving and reading, as a person", async () => {
  const run = new Run();

  /* ── Before step 1 ───────────────────────────────────────────────────── */

  run.begin("Before step 1: the build, the server, the account, the browser");
  // Side by side, each looked at in its own check below.
  const building = buildApp(join(OUTPUT, "app"));
  building.catch(() => {});

  const server = await run.check(
    {
      expected: "The throwaway Community Solid Server starts on this machine within 60 s.",
      cause: "The server package is missing or broken (`npm ci`), or the machine is too busy.",
      files: ["test/pods/server.ts", "package.json"],
    },
    async () => startServer(await freePort())
  );
  cleanup.push(() => server.stop());

  const { pod, read, put } = await run.check(
    {
      expected: "An account with a pod is made on the throwaway server, and signs in for the robot's own reads.",
      cause: "The app's account creation, which the tests reuse, no longer fits the server's account API. `npm run test:pods` tells more.",
      files: ["test/pods/accounts.ts", "src/lib/css-account.ts"],
    },
    async () => {
      const person = await createPerson(server.base, PERSON);
      const session = await signIn(server.base, person);
      cleanup.push(() => session.logout());
      return { pod: person.pod, read: (url: string) => session.fetch(url, { cache: "no-store" }), put: (url: string, body: string) => session.fetch(url, { method: "PUT", headers: { "Content-Type": "text/markdown" }, body }) };
    }
  );
  const folderUrl = `${pod}${FOLDER}/`;
  const noteUrl = folderUrl + NOTE;
  const listUrl = `${pod}settings/following.ttl`;

  const app = await run.check(
    {
      expected: "The app builds (`vite build`) and is served on this machine.",
      cause: "The build is broken. `npm run build` shows it alone.",
      files: ["vite.config.ts", "package.json", "test/browser/stage.ts"],
    },
    async () => {
      await building;
      return serveApp(join(OUTPUT, "app"), { defaultIdentifier: server.base, signupProvider: server.base, uploadLimits: {}, directory: null });
    }
  );
  cleanup.push(() => app.stop());

  const trap = await setTrap();
  run.trap = trap;
  cleanup.push(() => trap.stop());
  const browser: Browser = await run.check(
    {
      expected: "Chromium starts.",
      cause: "Playwright's Chromium is not installed on this machine: `npx playwright install chromium --no-shell` (add --with-deps on a bare Linux).",
      files: ["test/browser/stage.ts", ".github/workflows/ci.yml"],
    },
    () => openBrowser(trap)
  );
  cleanup.push(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 1541, height: 751 } });
  context.setDefaultTimeout(15_000);
  context.setDefaultNavigationTimeout(30_000);
  const watch = new Watch(context);
  run.watch = watch;

  /** After each step, so an error or a request that tried to leave is named where it happened. */
  const stepEnds = async (page: Page) => {
    await run.check(
      {
        page,
        expected: "No error in the page that its own code did not catch.",
        cause:
          "An exception in the app (or, before sign-in ends, in the server's own pages): the message and the address of the script are under Seen. The app's scripts are built, so for the line in src/ do the same step under `npm run dev` with the console open, or search src/ for the message.",
        files: ["src/main.ts", "the src/ file of the screen in the screenshot"],
      },
      async () => expect(watch.uncaught).toEqual([])
    );
    await run.check(
      {
        page,
        expected: "Nothing in the browser asked for an address outside this machine.",
        cause: "The app used a built-in address (its defaults point at the real provider) instead of /instance.json, or something new loads from the web.",
        files: ["src/instance.ts", "src/main.ts", "test/browser/stage.ts (serveApp, setTrap)"],
      },
      async () => expect(run.left()).toEqual([])
    );
  };
  /** What the pod holds, read apart from the browser. */
  const onPod = async (url: string): Promise<string> => {
    const res = await read(url);
    if (!res.ok) throw new Error(`The pod answered ${res.status} for ${url}.`);
    return res.text();
  };
  /** Every write to the note so far, for a failure's report. */
  const noteWrites = () =>
    watch.requests
      .filter((r) => r.method === "PUT" && r.url === noteUrl)
      .map((r) => `${r.page === tab1 ? "tab 1" : "tab 2"}: ${r.failed ?? r.status}`)
      .join(", ");
  /** All the pod holds outside `except`, rules included: each file's text, each folder as "(folder)". */
  const everything = async (except: string, folder = pod): Promise<Record<string, string>> => {
    const quads = new Parser({ baseIRI: folder }).parse(await onPod(folder));
    const inside = quads.filter((q) => q.predicate.value === "http://www.w3.org/ns/ldp#contains").map((q) => q.object.value);
    const all: Record<string, string> = { [folder]: "(folder)" };
    for (const url of [folder, ...inside]) {
      if (url === except) continue;
      const rules = await read(`${url}.acl`);
      if (rules.ok) all[`${url}.acl`] = await rules.text();
      if (url === folder) continue;
      if (url.endsWith("/")) Object.assign(all, await everything(except, url));
      else all[url] = await onPod(url);
    }
    return all;
  };
  const signInPages = async (page: Page, story: boolean) => {
    const { email, password } = credentialsOf(PERSON);
    await button(page, "Sign in").click();
    await page.getByLabel("Email").click();
    await page.keyboard.type(email);
    await page.getByLabel("Password").click();
    await page.keyboard.type(password);
    await run.screen(page, "sign-in-password", story ? "She signs in with her email and password." : undefined);
    await button(page, "Log in").click();
    await expect(button(page, "Authorize")).toBeEnabled();
    await expect(page.getByRole("radio")).toBeChecked();
    await run.screen(page, "sign-in-consent", story ? "She wants to go on to her files." : undefined);
    await button(page, "Authorize").click();
  };

  /* ── 1 · The right build ─────────────────────────────────────────────── */

  run.begin("Step 1: the right build");
  const tab1 = await context.newPage();
  await run.check(
    {
      page: tab1,
      expected: "The page's source names, in `app-version`, the solid-kit-core version package.json asks for.",
      cause: "The installed package is not the one package.json names (`npm ci`), or the version line is no longer written into the page.",
      files: ["vite.config.ts (versionMeta)", "package.json", "node_modules/solid-kit-core/package.json"],
    },
    async () => {
      const wanted = /solid-kit-core-(\d+\.\d+\.\d+)\.tgz$/.exec(JSON.parse(readFileSync("package.json", "utf8")).dependencies["solid-kit-core"])?.[1];
      expect(wanted, "the version in package.json's address for solid-kit-core").toBeTruthy();
      const source = await (await tab1.goto(app.url))!.text();
      const version = /<meta name="app-version" content="([^"]*)"/.exec(source)?.[1] ?? "(no app-version in the page)";
      expect(version.split(" · ").at(-1)).toBe(`solid-kit-core ${wanted}`);
    }
  );

  await run.check(
    {
      page: tab1,
      expected: "The sign-in screen, with the server's address already filled in.",
      cause: "The app did not start, or did not read /instance.json.",
      files: ["src/main.ts", "src/signup.ts", "src/instance.ts"],
    },
    async () => {
      await expect(tab1.getByLabel("Pod or WebID")).toHaveValue(server.base);
      await run.screen(tab1, "sign-in", "Nora keeps her files in a pod. She opens the app to get to them.");
    }
  );
  await stepEnds(tab1);

  /* ── 2 · A save that goes through ────────────────────────────────────── */

  run.begin("Step 2: sign in, and a save that goes through");
  await run.check(
    {
      page: tab1,
      expected: "Sign in, password and consent on the server's own pages, then back in the app on My pod.",
      cause: "Sign-in or the way back from it is broken, or the server's pages changed with its version.",
      files: ["src/lib/auth.ts", "src/main.ts", "src/onboarding.ts", "node_modules/@solid/community-server/templates/identity/"],
    },
    async () => {
      await signInPages(tab1, true);
      await expect(crumbs(tab1)).toHaveText("My pod");
      await expect(row(tab1, "profile/")).toBeVisible();
      await run.screen(tab1, "my-pod", "She wants to look at her files.");
    }
  );

  await run.check(
    {
      page: tab1,
      expected: `New folder, "${FOLDER}", Create: "Created ${FOLDER}/.", and the folder is in the list.`,
      cause: "Creating a folder failed, or the list was not read again after it, or was read but not redrawn.",
      files: ["src/places.ts (create-form, readFolder, redraw)", "src/lib/files.ts (createFolder)"],
    },
    async () => {
      await expect(row(tab1, `${FOLDER}/`)).toHaveCount(0);
      await button(tab1, "New folder").click();
      await tab1.getByLabel("Name of the new folder").click();
      await tab1.keyboard.type(FOLDER);
      await run.screen(tab1, "new-folder", "She wants a new folder for everything about her garden, and types its name.");
      await pressForMessage(tab1, button(tab1, "Create"), `Created ${FOLDER}/.`);
      await expect(row(tab1, `${FOLDER}/`)).toBeVisible();
      await run.screen(tab1, "folder-created", "She pressed Create.");
      await closeMessage(tab1);
    }
  );

  await run.check(
    {
      page: tab1,
      expected: `The new folder opens empty; New file, "${NOTE}", Create opens the editor on it.`,
      cause: "Creating a file failed, or the editor did not open once the file was read.",
      files: ["src/places.ts (create-form, readOne)", "src/lib/files.ts (createFile)", "src/editor.ts"],
    },
    async () => {
      await row(tab1, `${FOLDER}/`).getByRole("link").click();
      await expect(tab1.getByText("This folder is empty.")).toBeVisible();
      await run.screen(tab1, "folder-open", "She opens the folder.");
      await button(tab1, "New file").click();
      await tab1.getByLabel("Name of the new file").click();
      await tab1.keyboard.type(NOTE);
      await run.screen(tab1, "new-file", "She wants to write down her plans for the year, and types a name for the note.");
      await button(tab1, "Create").click();
      await expect(editor(tab1)).toBeVisible();
      await expect(button(tab1, "Save")).toBeDisabled();
      await run.screen(tab1, "editor-open", "She pressed Create, and wants to start writing.");
    }
  );

  /** The note as it should be on the pod, from what was typed and saved so far. */
  let note = "";
  await run.check(
    {
      page: tab1,
      expected: `A line typed shows "Unsaved changes"; Save says "Saved ${NOTE}.", "Unsaved changes" goes away, and the pod holds exactly the text typed, earlier lines included.`,
      cause: "The save did not reach the pod, or sent something else than the whole text, or the editor did not take in the saved version.",
      files: ["src/editor.ts (write)", "src/lib/files.ts (saveFile)", "src/lib/conditional.ts"],
    },
    async () => {
      await expect(tab1.getByText("Unsaved changes")).toBeHidden();
      const opened = await onPod(noteUrl);
      const typed = await addLine(tab1, opened, FIRST);
      await expect(tab1.getByText("Unsaved changes")).toBeVisible();
      await expect(tab1.getByRole("article").getByText(FIRST)).toBeVisible();
      await run.screen(tab1, "first-line", "She types a first line.");
      expect(await onPod(noteUrl), "the note on the pod before Save").toBe(opened);
      await pressForMessage(tab1, button(tab1, "Save"), `Saved ${NOTE}.`);
      await expect(tab1.getByText("Unsaved changes")).toBeHidden();
      await run.screen(tab1, "saved", "She pressed Save.");
      await closeMessage(tab1);
      expect(await onPod(noteUrl), "the note on the pod after Save, against the text typed").toBe(typed);
      await expect(editor(tab1)).toHaveValue(typed);
      note = typed;
    }
  );
  await stepEnds(tab1);

  /* ── 3 · A save that is refused ──────────────────────────────────────── */

  run.begin("Step 3: a save that is refused");
  const tab2 = await context.newPage();
  await run.check(
    {
      page: tab2,
      expected: `A second tab opens the app (signing in again if it asks), then ${FOLDER}/, ${NOTE}, and Edit.`,
      cause: "The session is not found again in a second tab, or the note does not open.",
      files: ["src/lib/auth.ts", "src/places.ts", "src/editor.ts"],
    },
    async () => {
      await tab2.goto(app.url);
      await expect(row(tab2, `${FOLDER}/`).or(button(tab2, "Sign in"))).toBeVisible({ timeout: 30_000 });
      const asked = await button(tab2, "Sign in").isVisible();
      console.log(`  the second tab ${asked ? "asked to sign in again" : "was signed in already"}`);
      if (asked) await signInPages(tab2, false);
      await expect(row(tab2, `${FOLDER}/`)).toBeVisible();
      await run.screen(tab2, "tab-2-my-pod", "She leaves the note open, and opens the app in a second browser tab.");
      await row(tab2, `${FOLDER}/`).getByRole("link").click();
      await row(tab2, NOTE).getByRole("link").click();
      await expect(tab2.getByRole("article").getByText(FIRST)).toBeVisible();
      await run.screen(tab2, "tab-2-note", "In the second tab, she opens the same note.");
      await button(tab2, "Edit").click();
      await expect(editor(tab2)).toHaveValue(note);
      await run.screen(tab2, "tab-2-edit", "In the second tab, she wants to add to it, and pressed Edit.");
    }
  );

  /** Tab 1's text, never saved. */
  let mine = "";
  await run.check(
    {
      page: tab2,
      expected: `With a line typed in tab 1 and not saved, a line saved in tab 2 goes through: "Saved ${NOTE}.", and the pod holds exactly tab 2's text.`,
      cause: "The save from the second tab failed or sent something else than the whole text, or the first tab wrote without being asked.",
      files: ["src/editor.ts (write)", "src/lib/files.ts (saveFile)"],
    },
    async () => {
      await tab1.bringToFront();
      mine = await addLine(tab1, note, TAB_1);
      await expect(tab1.getByRole("article").getByText(TAB_1)).toBeVisible();
      await run.screen(tab1, "tab-1-line", "Back in the first tab, she adds a line. She has not pressed Save there yet.");
      await tab2.bringToFront();
      const typed = await addLine(tab2, note, TAB_2);
      await expect(tab2.getByRole("article").getByText(TAB_2)).toBeVisible();
      await run.screen(tab2, "tab-2-line", "In the second tab, she adds another line.");
      await pressForMessage(tab2, button(tab2, "Save"), `Saved ${NOTE}.`);
      await run.screen(tab2, "tab-2-saved", "She pressed Save in the second tab.");
      await closeMessage(tab2);
      expect(await onPod(noteUrl), "the note on the pod, against the text typed in tab 2").toBe(typed);
      note = typed;
    }
  );

  // In three parts, because each has its own culprit: the app, the server, the editor.
  const refusal = tab1
    .getByRole("alert")
    .getByText(`Someone changed ${NOTE} since you opened it. Nothing was saved; your text is still here.`, { exact: true });
  let pressed = 0;
  await run.check(
    {
      page: tab1,
      expected: "Save in tab 1 sends the text with the version that was opened (`If-Match`).",
      cause: "The app saves without saying which version was opened, so the server cannot refuse and one person's text erases another's.",
      files: ["src/lib/files.ts (saveFile)", "src/lib/conditional.ts", "node_modules/solid-kit-core/dist/conditional.js (writeIfMatch)", "src/editor.ts (write)"],
    },
    async () => {
      await tab1.bringToFront();
      await expect(editor(tab1)).toHaveValue(mine);
      await expect(refusal).toHaveCount(0);
      pressed = watch.mark();
      await button(tab1, "Save").click();
      await watch.answers(pressed, tab1, "PUT", noteUrl);
      expect(watch.since(pressed, tab1, "PUT", noteUrl)[0].ifMatch, "the If-Match header of tab 1's save").toBeTruthy();
    }
  );
  await run.check(
    {
      page: tab1,
      expected: "The server refuses tab 1's save (412), because tab 2 saved since.",
      cause:
        "The app did send a version (the check before this one passed). Either the server accepts an outdated one, which is a fault of the throwaway server's version or settings and not of src/; or the app sent a newer version than the one its text came from.",
      files: ["test/pods/server.ts", "package.json (@solid/community-server)", "src/editor.ts (editing.etag)", "src/places.ts (readOne)"],
    },
    async () => expect(await watch.answers(pressed, tab1, "PUT", noteUrl), "the server's answers to tab 1's save").toEqual(["412"])
  );
  await run.check(
    {
      page: tab1,
      expected: `Tab 1 says "Someone changed ${NOTE} since you opened it. Nothing was saved; your text is still here.", the text typed is still in the editor, and the pod still holds tab 2's.`,
      cause: "On a refusal, the editor lost the text or did not show the message. The server did refuse.",
      files: ["src/editor.ts (write, its catch)", "src/lib/files.ts (saveFile, the 412)", "src/places.ts (bindEditor's changed)"],
    },
    async () => {
      await expect(refusal).toBeVisible();
      await run.screen(tab1, "tab-1-refused", "She goes back to the first tab and presses Save there.");
      await expect(editor(tab1)).toHaveValue(mine);
      expect(await onPod(noteUrl), "the note on the pod").toBe(note);
    }
  );
  await run.check(
    {
      page: tab1,
      expected: "Save pressed again in tab 1, with nothing else done, is refused again (412); the text typed is still there and the pod still holds tab 2's.",
      cause:
        "After a refusal the editor took the newer version as its own, so the next Save erases the other person's text without a word. Or, if Seen lists more writes than presses, the refused save was sent again by itself a moment later.",
      files: ["src/editor.ts (write, its catch: editing.etag must stay the version that was opened)", "src/lib/files.ts (saveFile)"],
    },
    async () => {
      const again = watch.mark();
      await button(tab1, "Save").click();
      expect(await watch.answers(again, tab1, "PUT", noteUrl), `the server's answers to the second press of Save (all writes: ${noteWrites()})`).toEqual(["412"]);
      // Off while it saves: back on once the editor has taken in the answer.
      await expect(button(tab1, "Save")).toBeEnabled();
      await expect(refusal).toBeVisible();
      await expect(editor(tab1)).toHaveValue(mine);
      expect(await onPod(noteUrl), `the note on the pod (writes: ${noteWrites()})`).toBe(note);
    }
  );

  await run.check(
    {
      page: tab1,
      expected: "More typed in tab 1 after the refusal, then Save: refused again (412); all the text typed is still there and the pod still holds tab 2's.",
      cause:
        "Typing after a refusal made the editor take the newer version as its own, so correcting a word and pressing Save erases the other person's text without a word. The second press just before, with nothing typed, was refused.",
      files: ["src/editor.ts (bindEditor's `input` listener: editing.etag must stay the version that was opened)", "src/editor.ts (write)", "src/lib/files.ts (saveFile)"],
    },
    async () => {
      const typing = watch.mark();
      mine = await addLine(tab1, mine, TAB_1_MORE);
      await expect(tab1.getByRole("article").getByText(TAB_1_MORE)).toBeVisible();
      // A person is slower than the robot: whatever the typing made the app ask for has its answer before Save.
      await expect
        .poll(() => watch.requests.slice(typing).filter((r) => r.page === tab1 && r.status === null && !r.failed).length, {
          message: "requests from tab 1 with no answer yet",
        })
        .toBe(0);
      const third = watch.mark();
      await button(tab1, "Save").click();
      expect(await watch.answers(third, tab1, "PUT", noteUrl), `the server's answers to Save after typing more (all writes: ${noteWrites()})`).toEqual(["412"]);
      await expect(button(tab1, "Save")).toBeEnabled();
      await expect(refusal).toBeVisible();
      await expect(editor(tab1)).toHaveValue(mine);
      expect(await onPod(noteUrl), `the note on the pod (writes: ${noteWrites()})`).toBe(note);
    }
  );

  await run.check(
    {
      page: tab1,
      expected: `"Replace my text with theirs" puts exactly tab 2's text in the editor and writes nothing. Close then shows the note with tab 2's line.`,
      cause: "The button did not read the file again, kept the old text, or saved something; or a save refused just before was written anyway a moment later (`src/lib/files.ts`, saveFile).",
      files: ["src/editor.ts (take-theirs)", "src/places.ts (bindEditor's saved and close)", "src/lib/files.ts (saveFile)"],
    },
    async () => {
      const mark = watch.mark();
      await expect(editor(tab1)).not.toHaveValue(note);
      await button(tab1, "Replace my text with theirs").click();
      await expect(editor(tab1)).toHaveValue(note);
      await expect(button(tab1, "Replace my text with theirs")).toHaveCount(0);
      await run.screen(tab1, "tab-1-theirs", "She presses “Replace my text with theirs”.");
      // The app says "Saved" here although nothing was: not checked, only closed if it is there.
      if (await tab1.locator(".toast").isVisible()) await closeMessage(tab1);
      await button(tab1, "Close").click();
      await expect(button(tab1, "Edit")).toBeVisible();
      await expect(tab1.getByRole("article").getByText(TAB_2)).toBeVisible();
      await expect(tab1.getByText(TAB_1)).toHaveCount(0);
      await run.screen(tab1, "tab-1-closed", "She is done with the note here, and presses Close.");
      expect(watch.since(mark, tab1, "PUT", noteUrl), "writes to the note from tab 1").toEqual([]);
      expect(await onPod(noteUrl), `the note on the pod (writes: ${noteWrites()})`).toBe(note);
    }
  );
  await stepEnds(tab1);

  /* ── 4 · A change to a list the app keeps ────────────────────────────── */

  run.begin("Step 4: a change to a list the app keeps");
  await run.check(
    {
      page: tab1,
      expected: `The ··· menu of ${FOLDER}/ copies its address with Copy link and says only she can open it, and the address pastes into "+ Add an address".`,
      cause: "Copying failed (a message then shows the address instead), the folder's rules were not read or not understood, or the form did not open or was redrawn while in use.",
      files: ["src/places.ts (renderMenu, copyItemLink, bindFollowing)", "src/who-opens.ts", "src/steps.ts (copyText)", "src/following-view.ts"],
    },
    async () => {
      await crumbs(tab1).getByRole("link", { name: "My pod" }).click();
      await button(tab1, `More for ${FOLDER}/`).click();
      const menu = tab1.getByRole("dialog", { name: `${FOLDER}/` });
      await expect(button(menu, "Change who can access it")).toBeEnabled();
      await run.screen(tab1, "folder-menu", "She wants the address of her garden folder, and opens the menu on its row.");
      await expect(menu.getByText("Link copied.")).toHaveCount(0);
      await button(menu, "Copy link").click();
      await expect(menu.getByText("Link copied. Only you can open this.", { exact: true })).toBeVisible();
      await expect(button(menu, "Add a person")).toBeVisible();
      await expect(button(menu, "Make it public")).toBeVisible();
      await run.screen(tab1, "address-copied", "She pressed Copy link.");
      await button(menu, "Close").click();
      await side(tab1).getByRole("link", { name: "+ Add an address" }).click();
      const field = tab1.getByLabel("Address someone shared with you");
      await expect(field).toHaveValue("");
      await field.click();
      await tab1.keyboard.press("Control+V");
      await expect(field).toHaveValue(folderUrl);
      await run.screen(tab1, "address-pasted", "She wants the folder in her list on the left, and pastes its address here.");
    }
  );

  await run.check(
    {
      page: tab1,
      expected: `Follow: "Following ${FOLDER}.", and ${FOLDER} is in the list on the left and in settings/following.ttl.`,
      cause: "Following could not read the address, or could not create or change the list.",
      files: ["src/lib/following.ts (follow, changeFollowing)", "src/places.ts (bindFollowing)", "src/lib/conditional.ts"],
    },
    async () => {
      await expect(side(tab1).getByRole("link", { name: FOLDER })).toHaveCount(0);
      await pressForMessage(tab1, button(tab1, "Follow"), `Following ${FOLDER}.`);
      await expect(side(tab1).getByRole("link", { name: FOLDER })).toBeVisible();
      await run.screen(tab1, "followed", "She pressed Follow.");
      await closeMessage(tab1);
      expect(followedIn(await onPod(listUrl), listUrl, folderUrl), "the folder in the pod's list").toEqual({ listed: true, favourite: false });
    }
  );

  await run.check(
    {
      page: tab1,
      expected: `Favourite: "Added to your favourites.", the button says "Remove from favourites", and still does after a reload.`,
      cause: "The change to the list was not saved (read, change, `If-Match`); or it was, and the reader handed back the list from before it (`src/lib/read.ts`); or the page after a reload does not show what the list says.",
      files: ["src/lib/following.ts (setFavourite, changeFollowing)", "src/lib/read.ts", "src/lib/conditional.ts", "src/places.ts (bindFollowing)"],
    },
    async () => {
      await side(tab1).getByRole("link", { name: FOLDER }).click();
      await expect(tab1.getByRole("heading", { name: FOLDER, exact: true })).toBeVisible();
      await expect(row(tab1, NOTE)).toBeVisible();
      await run.screen(tab1, "followed-open", "She opens it from the list on the left.");
      await expect(button(tab1, "Remove from favourites")).toHaveCount(0);
      await pressForMessage(tab1, button(tab1, "Favourite"), "Added to your favourites.");
      await expect(button(tab1, "Remove from favourites")).toBeVisible();
      await run.screen(tab1, "favourite", "She will need it often, and pressed Favourite.");
      await closeMessage(tab1);
      expect(followedIn(await onPod(listUrl), listUrl, folderUrl), "the folder in the pod's list").toEqual({ listed: true, favourite: true });
      await tab1.reload();
      await expect(button(tab1, "Remove from favourites")).toBeVisible({ timeout: 30_000 });
      await expect(button(tab1, "Favourite")).toHaveCount(0);
      await expect(row(tab1, NOTE)).toBeVisible();
      await run.screen(tab1, "favourite-reloaded", "Later, she reloads the page.");
    }
  );
  await stepEnds(tab1);

  /* ── 5 · What has not changed is not downloaded again ────────────────── */

  run.begin("Step 5: what has not changed is not downloaded again");
  const conditional: Omit<Check, "expected"> = {
    page: tab1,
    cause:
      "The list is no longer read through solid-kit-core's reader (or something reads it a second time without it), or its copy is dropped between two reads; a `failed` followed by 200 means the server's CORS refuses `If-None-Match`.",
    files: ["src/lib/read.ts", "src/lib/following.ts (readFollowing)", "node_modules/solid-kit-core/dist/read.js"],
  };
  let reloaded = 0;
  let asked = 0;
  await run.check(
    {
      ...conditional,
      expected: "After a reload, every GET for following.ttl answers 200.",
    },
    async () => {
      reloaded = watch.mark();
      asked = app.asked.length;
      await tab1.reload();
      await expect(button(tab1, "Remove from favourites")).toBeVisible({ timeout: 30_000 });
      await expect(row(tab1, NOTE)).toBeVisible();
      const answers = await watch.answers(reloaded, tab1, "GET", listUrl);
      expect(new Set(answers), `answers for following.ttl: ${answers.join(", ")}`).toEqual(new Set(["200"]));
      await run.screen(tab1, "reloaded");
    }
  );
  await run.check(
    {
      page: tab1,
      expected: "The browser's own cache is on, as a person's is (\"Disable cache\" not ticked): after the reload, the app's scripts come from it.",
      cause:
        "The robot's own set-up, not the app: the robot's small server no longer sends the scripts as `immutable` (it must match deploy/nginx-site.conf), or something in the robot turned the cache off, as Playwright's `route` does. Without the cache, the 200 and 304 below would not mean what they mean for a person.",
      files: ["test/browser/stage.ts (serveApp's Cache-Control, openBrowser)", "deploy/nginx-site.conf", "test/browser/robot.spec.ts (any `route`)"],
    },
    async () => {
      const scripts = watch.requests.slice(reloaded).filter((r) => r.page === tab1 && r.url.startsWith(`${app.url}assets/`) && r.url.endsWith(".js"));
      expect(scripts.length, "scripts the page loaded").toBeGreaterThan(0);
      expect(app.asked.slice(asked).filter((path) => path.endsWith(".js")), "scripts asked again from the server: the browser's cache is off").toEqual([]);
    }
  );
  const clicks: [string, () => Locator, () => Locator][] = [
    ["My pod", () => side(tab1).getByRole("link", { name: /^My pod/ }), () => row(tab1, `${FOLDER}/`)],
    [`${FOLDER}/`, () => row(tab1, `${FOLDER}/`).getByRole("link"), () => row(tab1, NOTE)],
    ["My pod again", () => side(tab1).getByRole("link", { name: /^My pod/ }), () => row(tab1, `${FOLDER}/`)],
  ];
  const clicked = watch.mark();
  let lastClick = 0;
  for (const [name, link, arrived] of clicks) {
    await run.check({ ...conditional, expected: `After clicking ${name}, every GET for following.ttl answers 304.` }, async () => {
      const mark = watch.mark();
      await link().click();
      lastClick = Date.now();
      await expect(arrived()).toBeVisible();
      const answers = await watch.answers(mark, tab1, "GET", listUrl);
      expect(new Set(answers), `answers for following.ttl: ${answers.join(", ")}`).toEqual(new Set(["304"]));
      await run.screen(tab1, `clicked-${name.replace(/\W+/g, "-").toLowerCase()}`);
    });
  }
  await stepEnds(tab1);

  /* ── 6 · A folder is always read in full ─────────────────────────────── */

  run.begin("Step 6: a folder is always read in full, so its list is current");
  const cell = (label: string) => row(tab1, NOTE).locator(`[data-label="${label}"]`);
  const minute = (date: Date) => date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const changedOnPod = async () => new Date((await read(noteUrl)).headers.get("last-modified") ?? NaN);
  /** The size the list should show: of the text typed, not of what the pod has. */
  const bytes = () => `${Buffer.byteLength(note)} bytes`;
  await run.check(
    {
      page: tab1,
      expected: `Since tab 2's save in step 3, nothing has changed ${NOTE} on the pod.`,
      cause:
        "Something wrote the note without anyone pressing Save. Most likely tab 1's save, refused in step 3, was written anyway afterwards (a retry, a timer): the 412 was shown, then the text sent again.",
      files: ["src/lib/files.ts (saveFile)", "src/editor.ts (write, its catch)", "src/lib/conditional.ts"],
    },
    async () => expect(await onPod(noteUrl), `the note on the pod (writes: ${noteWrites()})`).toBe(note)
  );
  await run.check(
    {
      page: tab1,
      expected: `${FOLDER}/ shows ${NOTE} with the size of the text saved and the time the pod has for it.`,
      cause: "The list shows something else than the folder's own description.",
      files: ["src/lib/files.ts (parseListing)", "src/places.ts (sizeCell, when)"],
    },
    async () => {
      await row(tab1, `${FOLDER}/`).getByRole("link").click();
      await expect(cell("Size")).toHaveText(bytes());
      await expect(cell("Last modified")).toContainText(minute(await changedOnPod()));
      await run.screen(tab1, "sizes-before", "She looks at what is in the garden folder.");
    }
  );
  const before = { size: await cell("Size").innerText(), time: await cell("Last modified").innerText(), changed: await changedOnPod() };

  await run.check(
    {
      page: tab2,
      expected: `A long line added in tab 2 is saved: "Saved ${NOTE}.", and the pod holds exactly the text typed, earlier lines included.`,
      cause:
        "The second save from the same editor failed. If the screen says someone changed the note, nobody did: after its first save the editor did not take in the new version (`editing.etag = fresh.etag`). Otherwise the save sent something else than the whole text.",
      files: ["src/editor.ts (write)", "src/lib/files.ts (saveFile)"],
    },
    async () => {
      await tab2.bringToFront();
      const typed = await addLine(tab2, note, LONG);
      await expect(tab2.getByRole("article").getByText(LONG)).toBeVisible();
      await run.screen(tab2, "tab-2-long-line", "In the second tab, the note is still open. She adds a longer line.");
      // The list shows minutes: saved within the same one, the old time and the new would read the same.
      await expect
        .poll(() => minute(new Date()), { message: "the clock's minute, to pass the last save's", timeout: 65_000, intervals: [500] })
        .not.toBe(minute(before.changed));
      await pressForMessage(tab2, button(tab2, "Save"), `Saved ${NOTE}.`);
      await run.screen(tab2, "tab-2-long-saved", "She pressed Save.");
      await closeMessage(tab2);
      expect(await onPod(noteUrl), "the note on the pod, against the text typed").toBe(typed);
      note = typed;
    }
  );

  await run.check(
    {
      page: tab1,
      expected: `In tab 1, without a reload, My pod then ${FOLDER}/: every GET for the folder answers 200, never 304.`,
      cause: "Folders are kept and revalidated like files: a server may answer 304 for a folder whose files changed, and the list then shows old sizes.",
      files: ["node_modules/solid-kit-core/dist/read.js (isFolder)", "src/lib/read.ts", "src/lib/files.ts (listFolder)"],
    },
    async () => {
      const mark = watch.mark();
      await tab1.bringToFront();
      await side(tab1).getByRole("link", { name: /^My pod/ }).click();
      await expect(row(tab1, `${FOLDER}/`)).toBeVisible();
      await run.screen(tab1, "my-pod-again", "Back in the first tab, she goes to My pod.");
      // My pod reads the folder too, for its count of items.
      const first = await watch.answers(mark, tab1, "GET", folderUrl);
      const opening = watch.mark();
      await row(tab1, `${FOLDER}/`).getByRole("link").click();
      const second = await watch.answers(opening, tab1, "GET", folderUrl);
      expect(new Set([...first, ...second]), `answers for the folder: ${[...first, ...second].join(", ")}`).toEqual(new Set(["200"]));
    }
  );
  await run.check(
    {
      page: tab1,
      expected: `${FOLDER}/ in tab 1 then shows the new size and time of ${NOTE}.`,
      cause: "The folder was read in full (the check before this one passed), but the list on screen is not what was read: its size or time was kept from before, or the list was not redrawn.",
      files: ["src/lib/files.ts (listFolder, parseListing)", "src/places.ts (readFolder, redraw, sizeCell, when)"],
    },
    async () => {
      const changed = await changedOnPod();
      expect(minute(changed), "the time of the new save, which must differ from the old").not.toBe(minute(before.changed));
      await expect(cell("Size")).toHaveText(bytes());
      await expect(cell("Size")).not.toHaveText(before.size);
      await expect(cell("Last modified")).toContainText(minute(changed));
      await expect(cell("Last modified")).not.toHaveText(before.time);
      await run.screen(tab1, "sizes-after", "She opens the garden folder.");
    }
  );
  await run.check(
    {
      ...conditional,
      expected: `From the clicks of step 5 to now, and for at least ${LOOK / 1000} s after the last one, every GET for following.ttl from tab 1 answered 304.`,
    },
    async () => {
      // A look for a set time, on purpose: nothing on screen says that no late request will come. Step 6
      // usually takes longer than this by itself, but not when the clock's minute changed at once.
      await expect
        .poll(() => Date.now() - lastClick, { message: "ms since step 5's last click", timeout: LOOK + 5_000, intervals: [250] })
        .toBeGreaterThanOrEqual(LOOK);
      const answers = await watch.answers(clicked, tab1, "GET", listUrl, clicks.length);
      expect(new Set(answers), `answers for following.ttl: ${answers.join(", ")}`).toEqual(new Set(["304"]));
    }
  );
  await stepEnds(tab1);

  /* ── On a phone: the menus ───────────────────────────────────────────── */

  run.begin("Between steps 6 and 7: on a phone, every menu stays inside the window");
  const desktop = tab1.viewportSize()!;
  for (const width of [360, 390, 411]) {
    await run.check(
      {
        page: tab1,
        expected: `In a window ${width} px wide, the menu under the avatar and every "···" menu of ${FOLDER}/ open with all they hold inside the window, left and right.`,
        cause:
          "What a menu is placed against moved: the avatar is no longer at the right end of the header (its menu opens to the left from there), or a menu is wider than the window. What is cut off on the left cannot be scrolled to, and does not make the page wider.",
        files: ["src/styles/backoffice.css (.account, .account-pop, .item-menu, and their phone rules under 40rem)", "src/shell.ts"],
      },
      async () => {
        await tab1.setViewportSize({ width, height: 751 });
        const inside = async (what: string, menu: Locator) => {
          await expect(menu).toBeVisible();
          const outside = await menu.evaluate((el) =>
            [el, ...el.querySelectorAll("*")]
              .map((part) => ({ part, box: part.getBoundingClientRect() }))
              .filter(({ part, box }) => !part.matches(".visually-hidden") && box.width > 0 && (box.left < 0 || box.right > document.documentElement.clientWidth))
              .map(({ part, box }) => `${part.tagName.toLowerCase()}.${part.className} from ${Math.round(box.left)} to ${Math.round(box.right)} px`)
          );
          expect(outside, `parts of ${what} outside a window ${width} px wide`).toEqual([]);
        };
        const avatar = tab1.locator(".account-menu > summary");
        await avatar.click();
        await inside("the menu under the avatar", tab1.locator(".account-pop"));
        await run.screen(tab1, `phone-${width}-account`);
        await avatar.click();
        await expect(tab1.locator(".account-pop")).toBeHidden();
        const more = tab1.getByRole("button", { name: /^More for / });
        const count = await more.count();
        expect(count, `"···" buttons in ${FOLDER}/`).toBeGreaterThan(0);
        for (let i = 0; i < count; i++) {
          const name = (await more.nth(i).getAttribute("aria-label"))!;
          await more.nth(i).click();
          await inside(`the menu "${name}"`, tab1.locator("#item-menu"));
          if (i === 0) await run.screen(tab1, `phone-${width}-item`);
          await tab1.keyboard.press("Escape");
          await expect(tab1.locator("#item-menu")).toHaveCount(0);
        }
      }
    );
  }
  await tab1.setViewportSize(desktop);
  await stepEnds(tab1);

  /* ── 7 · Clean up ────────────────────────────────────────────────────── */

  run.begin("Step 7: clean up");
  await run.check(
    {
      page: tab1,
      expected: `${FOLDER}, opened from the list on the left, shows ${NOTE} as it is now.`,
      cause: "The followed folder was not read again when opened, or was read and not redrawn.",
      files: ["src/places.ts (readFollowed)", "src/lib/following.ts (summarise)", "src/following-view.ts (renderFollowed)"],
    },
    async () => {
      await side(tab1).getByRole("link", { name: FOLDER }).click();
      await expect(button(tab1, "Unfollow")).toBeVisible();
      // What it last showed is drawn first, then what the pod says now.
      await expect(row(tab1, NOTE)).toContainText(bytes());
      await run.screen(tab1, "unfollow", "She no longer wants the folder in the list on the left, and opens it from there.");
    }
  );
  await run.check(
    {
      page: tab1,
      expected: `Unfollow: "Unfollowed ${FOLDER}.", gone from the left and from settings/following.ttl; the list and its README stay on the pod.`,
      cause: "The change to the list was not saved, or the screen was not redrawn from it.",
      files: ["src/lib/following.ts (unfollow, changeFollowing)", "src/places.ts (bindFollowing)", "src/lib/settings.ts"],
    },
    async () => {
      await pressForMessage(tab1, button(tab1, "Unfollow"), `Unfollowed ${FOLDER}.`);
      await expect(side(tab1).getByRole("link", { name: FOLDER })).toHaveCount(0);
      await run.screen(tab1, "unfollowed", "She pressed Unfollow.");
      await closeMessage(tab1);
      expect(followedIn(await onPod(listUrl), listUrl, folderUrl), "the folder in the pod's list").toEqual({ listed: false, favourite: false });
      expect(await onPod(`${pod}settings/README.md`)).toContain("# settings");
    }
  );

  // Not in the manual's steps, and not the reviewer's: the list is empty again before the next picture.
  const other = `${pod}profile/`;
  const kept = async (what: string, was: string[] | undefined) => {
    const now = followed(await onPod(listUrl), listUrl);
    expect(now[other], `the other address in the pod's list, after ${what}`).toBeTruthy();
    if (was) expect(now[other], `the other address in the pod's list, after ${what}`).toEqual(was);
    await expect(side(tab1).getByRole("link", { name: "profile" })).toBeVisible();
    return now;
  };
  const open = async (name: string) => {
    await side(tab1).getByRole("link", { name }).click();
    await expect(tab1.getByRole("heading", { name, exact: true })).toBeVisible();
  };
  const followTyped = async (address: string, name: string) => {
    await side(tab1).getByRole("link", { name: "+ Add an address" }).click();
    await tab1.getByLabel("Address someone shared with you").click();
    await tab1.keyboard.type(address);
    await pressForMessage(tab1, button(tab1, "Follow"), `Following ${name}.`);
    await closeMessage(tab1);
  };
  await run.check(
    {
      page: tab1,
      expected: `With another address (profile/) in the list, following ${FOLDER}, making it a favourite and unfollowing it each leave the other one exactly as it was: first while the other is not a favourite, then while it is.`,
      cause:
        "A change to the list writes only the entry it is about, drops the others, or changes them too (a favourite mark lost or gained): the new list must be made from every entry just read from the pod, with only this one changed.",
      files: ["src/lib/following.ts (follow, setFavourite, unfollow, serializeFollowing, parseFollowing)", "src/places.ts (bindFollowing)"],
    },
    async () => {
      await followTyped(other, "profile");
      for (const favourite of [false, true]) {
        const so = favourite ? "a favourite" : "not a favourite";
        if (favourite) {
          await open("profile");
          await pressForMessage(tab1, button(tab1, "Favourite"), "Added to your favourites.");
          await closeMessage(tab1);
        }
        expect(followedIn(await onPod(listUrl), listUrl, other), `the other address, before following ${FOLDER}`).toEqual({ listed: true, favourite });
        const was = (await kept("following it", undefined))[other];
        await followTyped(folderUrl, FOLDER);
        expect(Object.keys(await kept(`following ${FOLDER} (the other: ${so})`, was)).sort()).toEqual([folderUrl, other].sort());
        if (!favourite) await run.screen(tab1, "two-followed");
        await open(FOLDER);
        await pressForMessage(tab1, button(tab1, "Favourite"), "Added to your favourites.");
        await closeMessage(tab1);
        await kept(`making ${FOLDER} a favourite (the other: ${so})`, was);
        await pressForMessage(tab1, button(tab1, "Unfollow"), `Unfollowed ${FOLDER}.`);
        await closeMessage(tab1);
        expect(Object.keys(await kept(`unfollowing ${FOLDER} (the other: ${so})`, was))).toEqual([other]);
      }
      await open("profile");
      await pressForMessage(tab1, button(tab1, "Unfollow"), "Unfollowed profile.");
      await closeMessage(tab1);
      expect(followed(await onPod(listUrl), listUrl), "the pod's list, in the end").toEqual({});
    }
  );
  await run.check(
    {
      page: tab1,
      expected: "Every write of following.ttl, the whole run, said which version it changed (`If-Match`), or that it creates the list (`If-None-Match: *`).",
      cause: "The list is written without a version, so a change made meanwhile in another tab or app would be erased. One tab alone cannot show the loss.",
      files: ["src/lib/conditional.ts", "src/lib/following.ts (changeFollowing)", "node_modules/solid-kit-core/dist/conditional.js"],
    },
    async () => {
      const writes = watch.requests.filter((r) => r.method === "PUT" && r.url === listUrl);
      expect(writes.length, "writes of the list").toBeGreaterThan(1);
      expect(writes.filter((r) => !r.ifMatch && r.ifNoneMatch !== "*").length, `writes without a version, of ${writes.length}`).toBe(0);
    }
  );

  await run.check(
    {
      page: tab1,
      expected: `Delete… asks "Delete ${FOLDER} and the 1 item inside? This cannot be undone."; Delete says "Deleted ${FOLDER}/.", the pod has neither the folder nor the note, and everything else on it is as it was.`,
      cause: "Deleting did nothing, stopped partway or took more than the folder, or the list was not read again after it. Seen says which.",
      files: ["src/lib/move.ts (deleteTree, countInside)", "src/item-actions.ts", "src/places.ts (bindActions' done)"],
    },
    async () => {
      expect(await onPod(noteUrl), "the note on the pod before Delete").toBe(note);
      const rest = await everything(folderUrl);
      expect(Object.keys(rest), "what else is on the pod").toEqual(expect.arrayContaining([listUrl, `${pod}settings/README.md`, `${pod}profile/card`, `${pod}README`]));
      await side(tab1).getByRole("link", { name: /^My pod/ }).click();
      await button(tab1, `More for ${FOLDER}/`).click();
      const menu = tab1.getByRole("dialog", { name: `${FOLDER}/` });
      await button(menu, "Delete…").click();
      await expect(menu.getByText(`Delete ${FOLDER} and the 1 item inside? This cannot be undone.`, { exact: true })).toBeVisible();
      await expect(button(menu, "Change who can access it")).toBeEnabled();
      await run.screen(tab1, "delete", "The garden folder is no longer of use to her. She opens the menu on its row and presses “Delete…”.");
      await pressForMessage(tab1, button(menu, "Delete"), `Deleted ${FOLDER}/.`);
      await expect(row(tab1, `${FOLDER}/`)).toHaveCount(0);
      await expect(row(tab1, "profile/")).toBeVisible();
      await run.screen(tab1, "deleted", "She pressed Delete.");
      expect((await read(noteUrl)).status, "the note on the pod after Delete").toBe(404);
      expect((await read(folderUrl)).status, "the folder on the pod after Delete").toBe(404);
      expect(await everything(folderUrl), "what else is on the pod after Delete").toEqual(rest);
    }
  );
  await tab2.close();
  await stepEnds(tab1);

  /* ── 8 · Another version under an open tab ───────────────────────────── */

  run.begin("Step 8: another version under an open tab");
  const plansUrl = `${pod}plans/`;
  const planUrl = `${plansUrl}plan.md`;
  const plan = "# Plan\n\n```mermaid\nflowchart LR\n  Sow --> Water\n```\n";
  const bar = tab1.getByRole("region", { name: "Another version" });
  const files = ["src/version.ts", "src/bind.ts", "src/item-actions.ts", "src/main.ts (watchVersion)"];
  const aclUrl = `${plansUrl}.acl`;
  const drawer = tab1.getByRole("dialog", { name: "Who can access plans/" });
  const openDrawer = async () => {
    await button(tab1, "More for plans/").click();
    await button(tab1.getByRole("dialog", { name: "plans/" }), "Change who can access it").click();
    await expect(drawer.getByRole("radio", { name: "Only me" })).toBeEnabled();
  };
  /** Presses `press`, then really clicks where `other` is while the app's server has not answered yet. */
  const pressThenClick = async (press: Locator, other: Locator) => {
    const box = (await other.boundingBox())!;
    const mark = app.asked.length;
    app.slow = 1_500;
    await press.click();
    await expect.poll(() => app.asked.slice(mark).includes("/")).toBe(true);
    await tab1.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await tab1.keyboard.type("x");
  };
  await run.check(
    {
      page: tab1,
      expected: `With a slow app server: "Only me", Save, then a click on "Anyone with the link" during the wait writes "Only me". Save, then ✕ during the wait, writes nothing.`,
      cause: "The page still takes input while a change waits for the server's answer, or closing the drawer does not stop the change.",
      files: ["src/version.ts (sameVersion)", "src/access-panel.ts"],
    },
    async () => {
      expect((await put(planUrl, plan)).ok, "the note is on the pod").toBe(true);
      // Away and back: My pod is on screen already, and would not be read again.
      await row(tab1, "profile/").getByRole("link").click();
      await expect(row(tab1, "card")).toBeVisible();
      await side(tab1).getByRole("link", { name: /^My pod/ }).click();
      await openDrawer();
      await drawer.getByRole("radio", { name: "Only me" }).check();
      await pressThenClick(button(drawer, "Save"), drawer.getByRole("radio", { name: "Anyone with the link" }));
      await expect(tab1.locator(".toast")).toContainText("who can access it is updated", { timeout: 10_000 });
      app.slow = 0;
      await closeMessage(tab1);
      const rules = await onPod(aclUrl);
      expect(rules, "the rules written").not.toContain("foaf/0.1/Agent");
      await expect(drawer.getByRole("radio", { name: "Only me" })).toBeChecked();

      await drawer.getByRole("radio", { name: "Anyone with the link" }).check();
      const mark = watch.mark();
      await pressThenClick(button(drawer, "Save"), button(drawer, "Close"));
      await expect(drawer).toHaveCount(0);
      app.slow = 0;
      expect(watch.requests.slice(mark).filter((r) => r.method === "PUT"), "writes after ✕").toEqual([]);
      expect(await onPod(aclUrl), "the rules after ✕").toBe(rules);
    }
  );
  const typeRules = async () => {
    await openDrawer();
    await drawer.getByText("Technical rules", { exact: true }).click();
    await button(drawer, "Edit these rules").click();
    const area = drawer.locator("#raw-acl");
    await area.click();
    await tab1.keyboard.press("Control+End");
    await tab1.keyboard.type("\n# by hand");
    await expect(drawer.locator("#raw-save")).toBeEnabled();
    return area;
  };
  await run.check(
    {
      page: tab1,
      expected: "Technical rules, same slow server: Cancel during the wait writes nothing.",
      cause: "Cancel does not stop a change that waits for the server's answer.",
      files: ["src/version.ts (sameVersion)", "src/raw-rules.ts"],
    },
    async () => {
      const rules = await onPod(aclUrl);
      await typeRules();
      await drawer.locator("#raw-save").click();
      const mark = watch.mark();
      await pressThenClick(button(drawer, "Save anyway: I checked these rules"), drawer.locator("#raw-cancel"));
      await expect(drawer.locator("#raw-acl")).toHaveCount(0);
      app.slow = 0;
      expect(watch.requests.slice(mark).filter((r) => r.method === "PUT"), "writes after Cancel").toEqual([]);
      expect(await onPod(aclUrl), "the rules after Cancel").toBe(rules);
      await button(drawer, "Close").click();
    }
  );
  await run.check(
    {
      page: tab1,
      expected: "With the server's files replaced, opening a note with a diagram gives the message at the top, and no raw import error.",
      cause: "The failed import was not caught (`vite:preloadError`), or the check of the server's files did not see the change.",
      files: [...files, "src/ui/mermaid.ts"],
    },
    async () => {
      await row(tab1, "plans/").getByRole("link").click();
      await expect(row(tab1, "plan.md")).toBeVisible();
      await swapVersion(join(OUTPUT, "app"));
      await expect(bar).toHaveCount(0);
      await row(tab1, "plan.md").getByRole("link").click();
      await expect(tab1.getByText("a part of the app did not load")).toBeVisible();
      await expect(tab1.getByText("dynamically imported")).toHaveCount(0);
      await expect(bar).toContainText("Another version of this app is online.");
      await run.screen(tab1, "other-version");
    }
  );
  await run.check(
    {
      page: tab1,
      expected: "Text not saved: Reload says so and does not reload; Save still works.",
      cause: "The button did not ask whether something is unsaved, or saving a text is held back like a change to rules.",
      files: [...files, "src/places.ts (hasUnsaved)"],
    },
    async () => {
      await button(tab1, "Edit").click();
      const typed = await addLine(tab1, plan, "Harvest in July.");
      await button(bar, "Reload").click();
      await expect(bar).toContainText("Something you typed is not saved.");
      await expect(editor(tab1)).toHaveValue(typed);
      await pressForMessage(tab1, button(tab1, "Save"), "Saved plan.md.");
      await closeMessage(tab1);
      expect(await onPod(planUrl), "the note on the pod").toBe(typed);
      await button(tab1, "Close").click();
    }
  );
  await run.check(
    {
      page: tab1,
      expected: "Rules typed by hand, then Save in the old tab: refused in the drawer, the text still there, nothing written. The message at the top, whose click would close the drawer, is not shown until it is closed; the same on a phone.",
      cause: "The message shows under or over the open drawer, or the old version wrote the rules.",
      files: ["src/styles/backoffice.css (.version-bar)", "src/version.ts", "src/raw-rules.ts"],
    },
    async () => {
      await crumbs(tab1).getByRole("link", { name: "My pod" }).click();
      await expect(bar).toBeVisible();
      const rules = await onPod(aclUrl);
      const area = await typeRules();
      await drawer.locator("#raw-save").click();
      await button(drawer, "Save anyway: I checked these rules").click();
      await expect(drawer.getByRole("alert")).toContainText("Nothing was changed: another version of this app is online.");
      await expect(area).toHaveValue(/# by hand$/);
      await expect(bar).toBeHidden();
      await run.screen(tab1, "other-version-rules");
      const size = tab1.viewportSize()!;
      await tab1.setViewportSize({ width: 360, height: 740 });
      await expect(bar).toBeHidden();
      await tab1.setViewportSize(size);
      expect(await onPod(aclUrl), "the rules on the pod").toBe(rules);
      await button(drawer, "Close").click();
      await expect(bar).toBeVisible();
    }
  );
  /** From wherever the tab is, up to the question; answers its button. */
  const askDelete = async () => {
    const up = crumbs(tab1).getByRole("link", { name: "My pod" });
    if (await up.isVisible()) await up.click();
    await button(tab1, "More for plans/").click();
    const menu = tab1.getByRole("dialog", { name: "plans/" });
    await button(menu, "Delete…").click();
    await expect(button(menu, "Delete")).toBeEnabled();
    return button(menu, "Delete");
  };
  await run.check(
    {
      page: tab1,
      expected: "Delete is refused with the reason, and the pod still has the folder and the note.",
      cause: "The old version went on with a delete after the server changed.",
      files,
    },
    async () => {
      const mark = watch.mark();
      await (await askDelete()).click();
      await expect(bar).toContainText("Nothing was changed: another version of this app is online.");
      await run.screen(tab1, "other-version-delete");
      expect(watch.requests.slice(mark).filter((r) => r.method !== "GET" && r.method !== "HEAD").map((r) => `${r.method} ${r.url}`), "writes").toEqual([]);
      expect((await read(planUrl)).status, "the note on the pod").toBe(200);
    }
  );
  await run.check(
    {
      page: tab1,
      expected: "On a phone the message and its button stay inside the window. The button, by keyboard, opens the new version, where Delete works.",
      cause: "The reload brought back the old page from the browser's cache, or the check takes the version it runs for another one.",
      files,
    },
    async () => {
      const size = tab1.viewportSize()!;
      await tab1.setViewportSize({ width: 360, height: 740 });
      const box = (await bar.getByRole("button").boundingBox())!;
      expect(box.x >= 0 && box.x + box.width <= 360, `the button, from ${box.x}, ${box.width} wide`).toBe(true);
      await run.screen(tab1, "other-version-phone");
      await tab1.setViewportSize(size);
      await bar.getByRole("button").press("Enter");
      await expect(tab1.locator('script[type="module"][src^="/assets/other-main"]')).toHaveCount(1);
      await expect(crumbs(tab1).or(button(tab1, "Sign in")).first()).toBeVisible({ timeout: 30_000 });
      if (await button(tab1, "Sign in").isVisible()) await signInPages(tab1, false);
      await expect(row(tab1, "plans/")).toBeVisible({ timeout: 30_000 });
      await pressForMessage(tab1, await askDelete(), "Deleted plans/.");
      await expect(bar).toHaveCount(0);
      expect((await read(planUrl)).status, "the note on the pod").toBe(404);
    }
  );
  await stepEnds(tab1);

  const { screens, material } = run.counts;
  console.log(`${screens} screenshots, ${material} of them for the reviewer`);
});

/** The pod's own list: each address with all the list says about it, sorted. */
function followed(turtle: string, listUrl: string): Record<string, string[]> {
  const quads = new Parser({ baseIRI: listUrl }).parse(turtle);
  return Object.fromEntries(
    quads
      .filter((q) => q.predicate.value === "http://schema.org/url")
      .map((q) => [q.object.value, quads.filter((o) => o.subject.equals(q.subject)).map((o) => `${o.predicate.value} ${o.object.value}`).sort()])
  );
}

/** Whether the pod's own list holds this address, and as a favourite. */
function followedIn(turtle: string, listUrl: string, address: string): { listed: boolean; favourite: boolean } {
  const entry = followed(turtle, listUrl)[address];
  return { listed: entry !== undefined, favourite: entry?.some((line) => line.endsWith("#favourite true")) ?? false };
}
