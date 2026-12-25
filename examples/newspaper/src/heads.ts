import { z } from "zod";

import { type Language, words } from "./languages";

/** The cursor for the next page of a list. */
export const afterCursor = z.object({ after: z.string().optional() });

/** For a page that no entry describes. */
export const pageHead = (language: Language, title = "") => ({
  meta: [
    { title: title && `${title} | La Vigie` },
    { name: "description", content: words[language].motto },
  ],
});

export const frontHead = (language: Language, home = "/") => ({
  meta: [
    { title: `La Vigie, ${words[language].motto}` },
    { name: "description", content: words[language].motto },
  ],
  links: [
    { rel: "canonical", href: home + language },
    { rel: "alternate", hrefLang: "fr", href: `${home}fr` },
    { rel: "alternate", hrefLang: "en", href: `${home}en` },
    { rel: "alternate", type: "application/rss+xml", href: `/${language}/rss.xml` },
  ],
});
