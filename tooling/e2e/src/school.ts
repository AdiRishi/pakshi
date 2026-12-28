import { notFound } from "@tanstack/react-router";
import { action, field, query } from "pakshi";

import { site } from "./site";

export const openHomepage = query(async () => {
  const language = site.language;
  const homepage = await site.data.homepage.get({ language });
  const { items } = await site.data.articles.list({
    language,
    orderBy: { publishedAt: "desc" },
    limit: 10,
  });
  const menu = await site.menus.get("main", { language });
  return { homepage, news: items, menu };
});

export const openArticle = query({
  input: { slug: field.text() },
  run: async ({ input }) =>
    (await site.data.articles.get(input, { language: site.language })) ?? notFound(),
});

export const openGuide = query({
  input: { slug: field.text() },
  run: async ({ input }) => {
    const guide = await site.data.guides.get(input, {
      language: site.language,
      include: { parent: true },
    });
    return guide ?? notFound();
  },
});

/** What a family sends from a page that this small school doesn't have yet. */
export const askForVisit = action({
  input: {
    family: field.text(),
    email: field.text({ format: "email" }),
    children: field.number({ min: 1, default: 1 }),
    days: field.list({ fields: { day: field.date() } }),
  },
  run: async ({ input }) => {
    await site.system.data.visits.create(input);
  },
});
