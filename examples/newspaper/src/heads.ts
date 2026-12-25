import { z } from "zod";

import { type Language, words } from "./languages";

/** The cursor for the next page of a list. */
export const afterCursor = z.object({ after: z.string().optional() });

/** For a page that no entry describes. */
export const pageHead = (language: Language, title?: string) => ({
  meta: [
    { title: title ? `${title} | La Vigie` : "La Vigie" },
    { name: "description", content: words[language].motto },
  ],
});
