import { notFound } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { languages } from "./languages";
import { site } from "./site";

const page = z.object({ language: z.enum(languages), slug: z.string() });

export const openArticle = createServerFn()
  .validator(page)
  .handler(async ({ data: { language, slug } }) => {
    const article = await site.data.articles.get(
      { slug },
      { language, include: { section: true, authors: true } },
    );
    if (!article) throw notFound();
    return article;
  });

export const openSection = createServerFn()
  .validator(page)
  .handler(async ({ data: { language, slug } }) => {
    const section = await site.data.sections.get({ slug }, { language });
    if (!section) throw notFound();
    const { items } = await site.data.articles.list({
      language,
      where: { sectionId: section.id },
      orderBy: { publishedAt: "desc" },
      limit: 20,
    });
    return { section, articles: items };
  });
