/**
 * `npm run review:ux`: a Claude Code session looks at the screens of the last
 * robot run (test/browser/output/material/) knowing only what the person
 * wanted. Its instructions are prompt.md, beside this file.
 *
 *   npm run review:ux -- --dry-run   prepares the folder, prints the command, starts nothing
 *
 * The session starts in a new folder outside the repo that holds the
 * screenshots and story.md, and nothing else. Its answer, the pictures it
 * links and the list of files it read go to test/browser/reviews/<time>/.
 */
import { spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";

const REPO = realpathSync(resolve(import.meta.dirname, "../../.."));
const OUTPUT = join(REPO, "test/browser/output");
const MATERIAL = join(OUTPUT, "material");
const PROMPT = join(import.meta.dirname, "prompt.md");
/** Files Claude Code reads by itself, in its folder or any folder above it. */
const INSTRUCTIONS = ["CLAUDE.md", "CLAUDE.local.md", ".claude/CLAUDE.md", ".claude/rules", "AGENTS.md"];
/** Checked against `claude --help`. stream-json (which needs --verbose with -p) is what says which files were read. */
const ARGS = [
  "-p",
  "--model", "opus",
  "--tools", "Read",
  "--setting-sources", "",
  "--strict-mcp-config",
  "--disable-slash-commands",
  "--output-format", "stream-json",
  "--verbose",
];

function stop(message: string): never {
  console.error(`review:ux: ${message}`);
  process.exit(1);
}

function prepare(): { folder: string; files: string[] } {
  const result = join(OUTPUT, "result.json");
  if (!existsSync(result)) stop("no finished robot run to review. Run `npm run test:browser` first.");
  if (!JSON.parse(readFileSync(result, "utf8")).passed) stop("the last robot run failed, so its screens are incomplete. Fix it and run `npm run test:browser` again.");
  const files = readdirSync(MATERIAL).sort();
  const odd = files.filter((f) => f !== "story.md" && !/^\d{2}\.png$/.test(f));
  if (odd.length) stop(`unexpected files in ${MATERIAL}, not shown to the reviewer: ${odd.join(", ")}`);
  const pictures = files.filter((f) => f !== "story.md");
  const told = [...readFileSync(join(MATERIAL, "story.md"), "utf8").matchAll(/^\*\*(\d{2}\.png)\*\*: \S/gm)].map((m) => m[1]);
  if (!pictures.length || told.join() !== pictures.join()) stop("story.md and the screenshots do not match, one line each.");

  const folder = realpathSync(mkdtempSync(join(tmpdir(), "screens-")));
  if (folder.startsWith(REPO + sep)) stop(`${folder} is inside the repo. Set TMPDIR to a folder outside it.`);
  for (let at = folder; ; at = dirname(at)) {
    for (const name of INSTRUCTIONS) {
      if (existsSync(join(at, name))) stop(`${join(at, name)} would be read by the reviewer. Set TMPDIR to a folder with none above it.`);
    }
    if (at === dirname(at)) break;
  }
  for (const file of files) copyFileSync(join(MATERIAL, file), join(folder, file));
  return { folder, files };
}

/** Runs the session; every line it writes, as it came. */
function review(folder: string): Promise<{ code: number | null; lines: string[] }> {
  const env = { ...process.env };
  // Set when this runs from inside a Claude Code session: the reviewer is one of its own.
  delete env.CLAUDECODE;
  return new Promise((done, fail) => {
    const child = spawn("claude", ARGS, { cwd: folder, env, stdio: ["pipe", "pipe", "inherit"] });
    let out = "";
    child.stdout.on("data", (d) => (out += String(d)));
    child.once("error", fail);
    child.once("close", (code) => done({ code, lines: out.split("\n").filter(Boolean) }));
    child.stdin.on("error", () => {}); // it ended early: its exit code says so
    child.stdin.end(readFileSync(PROMPT, "utf8"));
  });
}

interface Message {
  type: string;
  is_error?: boolean;
  result?: string;
  message?: { content?: { type: string; name?: string; input?: Record<string, unknown> }[] };
}

const { folder, files } = prepare();
const shown = ARGS.map((a) => (/^[\w./-]+$/.test(a) ? a : `"${a}"`)).join(" ");
console.log(`Folder: ${folder}\n  ${files.length - 1} screenshots and story.md\nCommand, in that folder:\n  claude ${shown} < ${PROMPT}`);
if (process.argv.includes("--dry-run")) {
  console.log("Dry run: Claude was not started.");
  process.exit(0);
}

console.log("Reviewing: this takes some minutes.");
const { code, lines } = await review(folder).catch((err: Error) => stop(`claude did not start: ${err.message}`));
const out = join(REPO, "test/browser/reviews", new Date().toISOString().slice(0, 19).replaceAll(":", "-"));
mkdirSync(out, { recursive: true });
writeFileSync(join(out, "session.jsonl"), lines.join("\n") + "\n");

const messages = lines.flatMap((line): Message[] => {
  try {
    return [JSON.parse(line)];
  } catch {
    return []; // kept as it is in session.jsonl
  }
});
const uses = messages
  .filter((m) => m.type === "assistant")
  .flatMap((m) => m.message?.content ?? [])
  .filter((c) => c.type === "tool_use");
const read = [...new Set(uses.filter((u) => u.name === "Read").map((u) => resolve(folder, String(u.input?.file_path))))];
const expected = files.map((f) => join(folder, f));
const missed = expected.filter((f) => !read.includes(f));
const elsewhere = read.filter((f) => !expected.includes(f));
const others = [...new Set(uses.filter((u) => u.name !== "Read").map((u) => u.name))];
writeFileSync(
  join(out, "files-read.txt"),
  [
    `Asked to read, in ${folder}:`,
    ...read.map((f) => `  ${f}`),
    `Never opened: ${missed.join(", ") || "none"}`,
    `Asked for outside the material: ${elsewhere.join(", ") || "none"}`,
    `Other tools used: ${others.join(", ") || "none"}`,
  ].join("\n") + "\n"
);

const last = messages.findLast((m) => m.type === "result");
if (code !== 0 || !last || last.is_error || !last.result?.trim()) {
  stop(`no review: claude ended with code ${code}. ${last?.result ?? ""}\nWhat it wrote: ${join(out, "session.jsonl")}`);
}
const page = join(out, "review.md");
writeFileSync(page, last.result.trim() + "\n");
const linked = new Set([...last.result.matchAll(/!\[[^\]]*\]\((?:\.\/)?([^)\s]+)\)/g)].map((m) => m[1]));
for (const name of linked) {
  if (files.includes(name)) copyFileSync(join(folder, name), join(out, name));
  else console.log(`The page links ${name}, which is not one of the screenshots.`);
}

console.log(`\nReview: ${page}\nFiles it read: ${join(out, "files-read.txt")}`);
if (missed.length) console.log(`It never opened: ${missed.map((f) => f.slice(folder.length + 1)).join(", ")}`);
if (elsewhere.length || others.length) stop(`it asked for more than its material: see ${join(out, "files-read.txt")}`);
