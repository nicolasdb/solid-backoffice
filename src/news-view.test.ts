import { describe, it, expect, vi } from "vitest";

/** The New view's drawing (src/news-view.ts); the data is lib/news.ts's, tested there. */
vi.mock("./lib/news", () => ({ unseen: () => [], markSeen: () => {} }));
const { ago, renderNewsPage, renderNewsSection } = await import("./news-view");
import type { News, NewsItem } from "./lib/news";

const CONFIG = "https://pod.example/hs/config.ttl";
const NOW = Date.parse("2026-12-18T12:00:00Z");
const item = (n: number, extra: Partial<NewsItem> = {}): NewsItem => ({
  id: `https://pod.example/hs/snapshots/ana/notes/2026-12-1${n}T1000/`,
  kind: "file",
  title: `Note ${n}`,
  author: "https://pod.example/ana/profile/card#me",
  authorLabel: "ana",
  when: `2026-12-1${n}T10:00:00Z`,
  status: "pulled",
  snapshotUrl: `https://pod.example/hs/snapshots/ana/notes/2026-12-1${n}T1000/note-${n}.md`,
  sourceUrl: `https://pod.example/ana/notes/note-${n}.md`,
  ...extra,
});
const read = (items: NewsItem[]): News => ({ items, unreadable: null });
const box = (html: string) => {
  const div = document.createElement("div");
  div.innerHTML = html;
  return div;
};

describe("what a collective collected lately", () => {
  it("says when, the way a person does", () => {
    expect(ago("2026-12-18T11:59:40Z", NOW)).toBe("just now");
    expect(ago("2026-12-18T11:30:00Z", NOW)).toBe("30 min ago");
    expect(ago("2026-12-18T10:00:00Z", NOW)).toBe("2 h ago");
    expect(ago("2026-12-17T10:00:00Z", NOW)).toBe("yesterday");
    expect(ago("2026-12-15T10:00:00Z", NOW)).toBe("3 days ago");
    expect(ago("2026-12-01T10:00:00Z", NOW)).toBe(new Date("2026-12-01T10:00:00Z").toLocaleDateString());
    expect(ago("not a date", NOW)).toBe("");
  });

  it("shows three unseen items at most, then See all", () => {
    const news = read([item(4), item(3), item(2), item(1)]);
    const el = box(renderNewsSection(news, CONFIG, new Set(news.items.map((i) => i.id)), "0", NOW));
    expect(el.querySelectorAll(".news-item").length).toBe(3);
    expect(el.querySelector(".news-all")!.getAttribute("href")).toBe(`#/c/${encodeURIComponent(CONFIG)}/new`);
    expect(el.querySelector(".news-title")!.getAttribute("href")).toBe(`#/f/${encodeURIComponent(item(4).snapshotUrl)}`);
    expect(el.textContent).toContain("file · ana · 4 days ago");
  });

  it("says one quiet line when there is no list to show", () => {
    expect(box(renderNewsSection(read([item(1)]), CONFIG, new Set(), "0", NOW)).textContent).toContain("Nothing new since your last visit. See all");
    expect(box(renderNewsSection({ items: [], unreadable: "forbidden" }, CONFIG, new Set())).textContent).toBe("You cannot read what this collective collected.");
    expect(box(renderNewsSection({ items: [], unreadable: "absent" }, CONFIG, new Set())).textContent).toBe("Nothing collected yet.");
    const failed = box(renderNewsSection({ items: [], unreadable: "error", detail: "500" }, CONFIG, new Set()));
    expect(failed.querySelector("#news-retry-0")).not.toBeNull();
    expect(renderNewsSection(undefined, CONFIG, new Set())).toBe("");
  });

  it("lists everything on its page, newest first, unseen marked, links never nested", () => {
    const news = read([
      item(3, { status: "removed-at-source" }),
      item(2),
      { ...item(1), kind: "pad", title: "agenda", author: null, authorLabel: "pad", status: "saved", sourceUrl: "https://pad.example/p/agenda" },
    ]);
    const el = box(renderNewsPage("HyperScope", CONFIG, news, new Set([item(2).id]), NOW));
    expect([...el.querySelectorAll(".news-title")].map((a) => a.textContent)).toEqual(["Note 3", "Note 2", "agenda"]);
    expect(el.querySelectorAll(".news-item.is-new").length).toBe(1);
    expect(el.querySelector("#news-seen-all")).not.toBeNull();
    expect(el.querySelectorAll("a a").length).toBe(0);
    const [removed, file, pad] = [...el.querySelectorAll(".news-item")];
    expect(removed.textContent).toContain("removed at source");
    expect(removed.querySelector(".news-source")).toBeNull();
    expect(file.querySelector(".news-source")!.getAttribute("href")).toBe(`#/f/${encodeURIComponent(item(2).sourceUrl!)}`);
    expect(file.textContent).toContain("Original on ana's pod");
    expect(pad.querySelector(".news-source")!.getAttribute("href")).toBe("https://pad.example/p/agenda");
    expect(pad.textContent).not.toContain("pad · pad");
    expect(el.querySelector(".crumbs a[href^='#/c/']")!.textContent).toBe("HyperScope");
  });

  it("offers no Mark all as seen when nothing is new", () => {
    const el = box(renderNewsPage("HyperScope", CONFIG, read([item(1)]), new Set(), NOW));
    expect(el.querySelector("#news-seen-all")).toBeNull();
  });
});
