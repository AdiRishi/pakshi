import { action, field, query } from "pakshi";

import { site } from "./site";

/** An action, because a question can be personal and must not end up in an address. */
export const ask = action({
  input: { question: field.text({ maxLength: 200 }) },
  limit: { times: 30, per: "minute" },
  refusals: { too_many: "Give it a minute, and ask again." },
  refresh: false,
  run: async ({ input }) => {
    const found = await site.search.find(input.question, { mode: "hybrid", limit: 12 });
    return found.map(({ collection, entry, passage }) => ({
      kind: collection,
      title: collection === "quotes" ? null : entry.title,
      url: passage.at === null ? entry.url : `${entry.url}?t=${Math.floor(passage.at)}`,
      words: passage.text,
    }));
  },
});

export const moreLikeThis = query({
  input: { talkId: field.text() },
  run: async ({ input }) => {
    const found = await site.search.like(
      { talks: input.talkId },
      { mode: "semantic", in: ["talks"], limit: 3 },
    );
    return found.map(({ entry }) => ({ title: entry.title, url: entry.url }));
  },
});
