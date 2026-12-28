/**
 * The collective's "New" view (vps-infra docs/explanation/mom-team-sharing-journey.md,
 * step 3): what it collected lately, so a member sees new things without
 * hunting. The data is `src/lib/news.ts`; this file only draws it.
 *
 * - In one collective opened (src/member.ts, src/admin.ts): a short "New"
 *   section, at most three unseen items, then "See all".
 * - `#/c/<address>/new` (src/router.ts): everything, newest first, the
 *   unseen ones with a dot, and "Mark all as seen".
 *
 * An item opens read only in the followed view (`#/f/<snapshot>`), the one
 * used for any address read with your WebID; opening it marks it seen. "Seen"
 * lives on this browser only (lib/news.ts), so it is read at render time,
 * never kept in the last load.
 */
import { markSeen, unseen, type News, type NewsItem } from "./lib/news";
import { routeHref } from "./router";
import { esc, renderError } from "./ui/patterns";

/** How many unseen items the section in a collective shows. */
export const SECTION_LIMIT = 3;

/** The ids of the items not seen yet; none when the news cannot be read, or seen cannot be told. */
export function unseenIds(news: News | null | undefined, webId: string, group: string): Set<string> {
  if (!news || news.unreadable || !news.items.length) return new Set();
  try {
    return new Set(unseen(news.items, webId, group).map((item) => item.id));
  } catch {
    return new Set(); // seen cannot be told on this browser: nothing is called new
  }
}

/** Marks these items seen; a browser that keeps nothing simply shows them again. */
export function markItemsSeen(ids: string[], webId: string, group: string): void {
  if (!ids.length) return;
  try {
    markSeen(ids, webId, group);
  } catch {
    /* storage blocked: they stay new */
  }
}

/** "just now", "5 min ago", "2 h ago", "yesterday", "3 days ago", then the date. */
export function ago(iso: string, now = Date.now()): string {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return "";
  const minutes = Math.floor((now - then) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "yesterday";
  if (days < 7) return `${days} days ago`;
  return new Date(then).toLocaleDateString();
}

function removed(item: NewsItem): boolean {
  return item.status === "removed-at-source";
}

/** Kind, who, when: one line under the title. */
function facts(item: NewsItem, now: number): string {
  return [item.kind, item.kind === "pad" ? "" : item.authorLabel, ago(item.when, now), removed(item) ? "removed at source" : ""]
    .filter(Boolean)
    .map(esc)
    .join(" · ");
}

/** The title, opening the collective's copy read only. */
function titleLink(item: NewsItem): string {
  return `<a class="news-title" href="${routeHref({ name: "followed", address: item.snapshotUrl })}" data-news-id="${esc(item.id)}">${esc(item.title)}</a>`;
}

/**
 * Where the original is, beside the title (never inside its link). A file's
 * is on the member's pod, read with your WebID; a pad's is the pad itself.
 */
function originalLink(item: NewsItem): string {
  const source = item.sourceUrl;
  if (!source || removed(item) || !/^https?:\/\//i.test(source)) return "";
  if (item.kind === "pad") {
    return `<a class="news-source" href="${esc(source)}" target="_blank" rel="noopener noreferrer">Original pad</a>`;
  }
  return `<a class="news-source" href="${routeHref({ name: "followed", address: source })}">Original on ${esc(item.authorLabel)}'s pod</a>`;
}

/** What to say instead of a list; null when there is a list to show. */
function quietLine(news: News, fresh: Set<string>, seeAll: string | null): string | null {
  if (news.unreadable === "forbidden") return `<p class="meta news-line">You cannot read what this collective collected.</p>`;
  if (news.unreadable === "absent" || (!news.unreadable && !news.items.length)) return `<p class="meta news-line">Nothing collected yet.</p>`;
  if (!news.unreadable && seeAll !== null && !fresh.size) {
    return `<p class="meta news-line">Nothing new since your last visit. <a href="${seeAll}">See all</a></p>`;
  }
  return null;
}

function errorBox(news: News, id: string): string {
  return `<div class="news-error">${renderError({
    title: "What it collected cannot be read now",
    detail: news.detail ?? "The collective's list of copies did not answer.",
    action: { label: "Try again", id },
    technical: news.detail,
  })}</div>`;
}

/**
 * The section at the top of one collective opened. `address` is the one the
 * collective is opened by (its entry file); `key` keeps ids apart when a
 * screen holds more than one.
 */
export function renderNewsSection(news: News | null | undefined, address: string, fresh: Set<string>, key = "0", now = Date.now()): string {
  if (!news) return "";
  const seeAll = routeHref({ name: "news", address });
  if (news.unreadable === "error") return errorBox(news, `news-retry-${key}`);
  const quiet = quietLine(news, fresh, seeAll);
  if (quiet) return quiet;
  const shown = news.items.filter((item) => fresh.has(item.id)).slice(0, SECTION_LIMIT);
  const more = fresh.size - shown.length;
  return `
    <section class="step news" aria-labelledby="news-title-${esc(key)}" data-news>
      <div class="step-head">
        <h2 id="news-title-${esc(key)}">New</h2>
        <a class="news-all" href="${seeAll}">See all${more > 0 ? ` (${more} more)` : ""}</a>
      </div>
      <ul class="news-list">
        ${shown
          .map((item) => `<li class="news-item">${titleLink(item)}<span class="meta">${facts(item, now)}</span></li>`)
          .join("")}
      </ul>
    </section>`;
}

/** `#/c/<address>/new`: everything it collected, newest first. */
export function renderNewsPage(name: string, address: string, news: News | null | undefined, fresh: Set<string>, now = Date.now()): string {
  const back = routeHref({ name: "collective", address });
  const head = `
    <header class="view-head path-head">
      <nav class="crumbs" aria-label="Path">
        <a href="#/c">Collectives</a> <span aria-hidden="true">/</span>
        <a href="${back}">${esc(name)}</a> <span aria-hidden="true">/</span>
        <h1 data-view-title aria-current="page">New</h1>
      </nav>
      <div class="path-side">${
        fresh.size ? `<button type="button" class="ghost small" id="news-seen-all">Mark all as seen</button>` : ""
      }</div>
    </header>`;

  let body: string;
  if (!news) {
    body = `<p class="meta news-line">${esc(name)} does not collect shared folders: there is nothing new to show. <a href="${back}">Back to ${esc(name)}</a></p>`;
  } else if (news.unreadable === "error") {
    body = errorBox(news, "news-retry-page");
  } else {
    body =
      quietLine(news, fresh, null) ??
      `<ul class="news-list is-page">${news.items
        .map((item) => {
          const isNew = fresh.has(item.id);
          const source = originalLink(item);
          return `
          <li class="news-item${isNew ? " is-new" : ""}">
            <span class="news-dot" aria-hidden="true"></span>
            <span class="news-main">
              ${isNew ? `<span class="visually-hidden">New: </span>` : ""}${titleLink(item)}
              <span class="meta">${facts(item, now)}${source ? ` · ${source}` : ""}</span>
            </span>
          </li>`;
        })
        .join("")}</ul>`;
  }
  return `${head}<div class="news-page">${body}</div>`;
}

/**
 * Opening an item marks it seen (the link then goes on to the followed view);
 * "Mark all as seen" marks every item and redraws; "Try again" reads again.
 */
export function bindNews(app: HTMLElement, news: News | null | undefined, webId: string, group: string, rerender: () => void): void {
  app.querySelectorAll<HTMLAnchorElement>("a[data-news-id]").forEach((link) =>
    link.addEventListener("click", () => markItemsSeen([link.dataset.newsId!], webId, group))
  );
  app.querySelector<HTMLButtonElement>("#news-seen-all")?.addEventListener("click", () => {
    markItemsSeen((news?.items ?? []).map((item) => item.id), webId, group);
    rerender();
  });
  app.querySelectorAll<HTMLButtonElement>("[id^=news-retry-]").forEach((button) => button.addEventListener("click", rerender));
}
