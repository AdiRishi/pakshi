import { notFound } from "@tanstack/react-router";
import { field, query } from "pakshi";

import { site } from "./site";

const page = { slug: field.text() };

export const openArticle = query({
  input: page,
  run: async ({ input }) =>
    (await site.data.articles.get(input, { include: { section: true, authors: true } })) ??
    notFound(),
});

export const openSection = query({
  input: page,
  run: async ({ input }) => {
    const section = await site.data.sections.get(input);
    if (!section) return notFound();
    const { items } = await site.data.articles.list({
      where: { sectionId: section.id },
      orderBy: { publishedAt: "desc" },
      limit: 20,
    });
    return { section, articles: items };
  },
});
