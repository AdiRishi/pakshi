import type { Language } from "./languages";
import { words } from "./languages";
import { site } from "./site";
import type { Teaser } from "./stories";

const escape = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const xml = (body: string) =>
  new Response(`<?xml version="1.0" encoding="UTF-8"?>\n${body}`, {
    headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "max-age=300" },
  });

/** `page` is the page that shows the same stories, such as "/fr/sport". */
export function feed(
  title: string,
  page: `/${string}`,
  language: Language,
  stories: readonly Teaser[],
) {
  const items = stories.map(({ slug, title: headline, standfirst, section, publishedAt }) => {
    const url = escape(site.url(`/${language}/articles/${slug}`));
    return `<item><title>${escape(headline)}</title><link>${url}</link><guid>${url}</guid>
<pubDate>${new Date(publishedAt).toUTCString()}</pubDate><category>${escape(section)}</category>
<description>${escape(standfirst ?? "")}</description></item>`;
  });
  return xml(`<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel>
<title>${escape(title)}</title><link>${escape(site.url(page))}</link>
<description>${escape(words[language].motto)}</description><language>${language}</language>
<atom:link href="${escape(site.url(`${page}/rss.xml`))}" rel="self" type="application/rss+xml"/>
${items.join("\n")}
</channel></rss>`);
}

/** Google News wants the stories of the last two days, each in every language that it has. */
export async function newsSitemap() {
  const since = new Date(site.now().getTime() - 2 * 24 * 60 * 60 * 1000);
  const pages: string[] = [];
  for (const language of ["fr", "en"] as const)
    for await (const story of site.data.stories.all({
      language,
      where: { publishedAt: { gte: since } },
      orderBy: { publishedAt: "desc" },
    }))
      pages.push(`<url><loc>${escape(story.url)}</loc><news:news>
<news:publication><news:name>La Vigie</news:name><news:language>${language}</news:language></news:publication>
<news:publication_date>${story.publishedAt.toISOString()}</news:publication_date>
<news:title>${escape(story.title)}</news:title></news:news></url>`);
  return xml(`<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:news="http://www.google.com/schemas/sitemap-news/0.9">
${pages.join("\n")}
</urlset>`);
}
