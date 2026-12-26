import { notFound } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { site } from "./site";

const language = "en-GB";

export const openHomepage = createServerFn().handler(async () => {
  const homepage = await site.data.homepage.get({ language });
  const { items } = await site.data.articles.list({
    language,
    orderBy: { publishedAt: "desc" },
    limit: 10,
  });
  const menu = await site.menus.get("main", { language });
  return { homepage, news: items, menu };
});

export const openArticle = createServerFn()
  .validator(z.object({ slug: z.string() }))
  .handler(async ({ data }) => {
    const article = await site.data.articles.get(data, { language });
    if (!article) throw notFound();
    return article;
  });

/** What a family sends from a page that this small school doesn't have yet. */
export const askForVisit = createServerFn({ method: "POST" })
  .validator(
    z.object({
      family: z.string(),
      email: z.string(),
      children: z.number(),
      days: z.array(z.string()),
      note: z.string().optional(),
    }),
  )
  .handler(async ({ data: { days, ...visit } }) => {
    const { id } = await site.system.data.visits.create({
      ...visit,
      days: days.map((day) => ({ day })),
    });
    return id;
  });
