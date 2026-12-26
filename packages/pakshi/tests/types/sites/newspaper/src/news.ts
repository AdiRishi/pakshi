import { notFound } from "@tanstack/react-router";
import { field, query } from "pakshi";

import { languages } from "./languages";
import { site } from "./site";

const page = { language: field.select({ options: languages }), slug: field.text() };

export const openArticle = query({
  input: page,
  run: async ({ input: { language, slug } }) =>
    (await site.data.articles.get(
      { slug },
      { language, include: { section: true, authors: true } },
    )) ?? notFound(),
});

export const openSection = query({
  input: page,
  run: async ({ input: { language, slug } }) => {
    const section = await site.data.sections.get({ slug }, { language });
    if (!section) return notFound();
    const { items } = await site.data.articles.list({
      language,
      where: { sectionId: section.id },
      orderBy: { publishedAt: "desc" },
      limit: 20,
    });
    return { section, articles: items };
  },
});
