import { clock, weekday } from "./settings";
import { site } from "./site";
import type { Language, Part } from "./wedding";

/** The days for one household, or those that everybody may see. */
export async function readPlan(language: Language, invitedTo?: readonly Part[]) {
  const [days, notes] = await Promise.all([
    site.data.days.list({
      language,
      where: invitedTo ? { part: { in: invitedTo } } : { onFrontPage: true },
      orderBy: { starts: "asc" },
    }),
    site.data.notes.list({ language, orderBy: { position: "asc" }, limit: 100 }),
  ]);
  return {
    days: days.items.map(({ id, part, title, starts, ends, place, map, wear, words }) => ({
      id,
      part,
      title,
      when: weekday(starts, language),
      from: clock(starts, language),
      until: ends && clock(ends, language),
      place,
      map,
      wear,
      words,
    })),
    notes: notes.items.map(({ id, title, words }) => ({ id, title, words })),
  };
}

export type Plan = Awaited<ReturnType<typeof readPlan>>;
