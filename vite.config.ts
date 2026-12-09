import { defineConfig, type Plugin } from "vitest/config";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
import { execSync } from "node:child_process";

/**
 * Which build a page is: `<meta name="app-version">` in every HTML entry, e.g.
 * "solid-backoffice 0.6.0 · 1a2b3c4 · solid-kit-core 0.3.0". The commit comes
 * from CI (GITHUB_SHA) or git; neither (a Docker build without .git): left out.
 */
function versionMeta(): Plugin {
  const pkg = (path: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, path), "utf8"));
  let commit = (process.env.GITHUB_SHA ?? "").slice(0, 7);
  if (!commit) {
    try {
      commit = execSync("git rev-parse --short HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
    } catch {
      commit = "";
    }
  }
  let core = "";
  try {
    core = `solid-kit-core ${pkg("node_modules/solid-kit-core/package.json").version}`;
  } catch {
    core = "";
  }
  const app = pkg("package.json");
  const content = [`${app.name} ${app.version}`, commit, core].filter(Boolean).join(" · ");
  return {
    name: "version-meta",
    transformIndexHtml: () => [{ tag: "meta", attrs: { name: "app-version", content }, injectTo: "head" }],
  };
}

export default defineConfig({
  plugins: [versionMeta()],
  build: {
    rollupOptions: {
      input: {
        // The app itself.
        main: resolve(import.meta.dirname, "index.html"),
        // The design system, built and deployed alongside it so it has a URL.
        // See docs/manual-tests.md — it is how the theme is checked by eye.
        styleguide: resolve(import.meta.dirname, "styleguide.html"),
        // The UX patterns, running. Same reason: a guideline you can click is
        // one that cannot drift from the components it describes.
        guidelines: resolve(import.meta.dirname, "guidelines.html"),
      },
    },
  },
  test: {
    // The kit's code is browser code; jsdom-free tests stub what they need,
    // but localStorage and DOM globals have to exist for draft.ts.
    environment: "jsdom",
    include: ["src/**/*.test.ts"],
  },
});
