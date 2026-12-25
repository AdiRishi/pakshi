import { createServerFn } from "@tanstack/react-start";
import { refused } from "pakshi";
import { z } from "zod";

import { site } from "./site";

/** POST, because a question can be personal and must not end up in an address. */
export const ask = createServerFn({ method: "POST" })
  .validator(z.object({ question: z.string().trim().min(1).max(200) }))
  .handler(async ({ data }) => {
    try {
      await site.rateLimit("ask", { times: 30, per: "minute" });
    } catch (error) {
      if (refused(error, "too_many")) return "Give it a minute, and ask again.";
      throw error;
    }
    const found = await site.search.find(data.question, { limit: 12 });
    return found.map(({ collection, entry, passage }) => ({
      kind: collection,
      title: collection === "quotes" ? null : entry.title,
      url: passage.at === null ? entry.url : `${entry.url}?t=${Math.floor(passage.at)}`,
      words: passage.text,
    }));
  });

export const moreLikeThis = createServerFn()
  .validator(z.object({ talkId: z.string() }))
  .handler(async ({ data }) => {
    const found = await site.search.like({ talks: data.talkId }, { in: ["talks"], limit: 3 });
    return found.map(({ entry }) => ({ title: entry.title, url: entry.url }));
  });
