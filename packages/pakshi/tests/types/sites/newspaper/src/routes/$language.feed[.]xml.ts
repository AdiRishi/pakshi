import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import { languages } from "../languages";
import { site } from "../site";

const escape = (text: string) => text.replace(/[<>&"]/g, (c) => `&#${c.charCodeAt(0)};`);

export const Route = createFileRoute("/$language/feed.xml")({
  server: {
    handlers: {
      async GET({ params }) {
        const language = z.enum(languages).safeParse(params.language).data;
        if (!language) return new Response("Not found", { status: 404 });
        const { items } = await site.data.articles.list({
          language,
          orderBy: { publishedAt: "desc" },
          limit: 30,
        });
        const entries = items.map(
          ({ title, intro, url, publishedAt }) =>
            `<item><title>${escape(title)}</title><link>${url}</link><guid>${url}</guid>` +
            `<description>${escape(intro)}</description><pubDate>${publishedAt.toUTCString()}</pubDate></item>`,
        );
        return new Response(
          `<rss version="2.0"><channel><title>Lagazet Moris</title><link>${site.url(`/${language}`)}</link>` +
            `<description>News from Mauritius</description>${entries.join("")}</channel></rss>`,
          { headers: { "Content-Type": "application/rss+xml; charset=utf-8" } },
        );
      },
    },
  },
});
