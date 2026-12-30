import { currentOption } from "pakshi";

import { clock, weekday } from "./dates";
import { site } from "./site";
import { parts, type Language, type Part } from "./wedding";

/** The days for one household, or those that everybody may see. */
export async function readPlan(language: Language, invitedTo?: readonly Part[]) {
  const [days, notes] = await Promise.all([
    site.data.days.all({
      language,
      where: invitedTo ? { part: { in: invitedTo } } : { onFrontPage: true },
      orderBy: { starts: "asc" },
    }),
    site.data.notes.all({ language, orderBy: { position: "asc" } }),
  ]);
  return {
    days: days.map(({ id, part, title, starts, ends, place, map, wear, words }) => ({
      id,
      part: currentOption(parts, part) ?? null,
      title,
      when: weekday(starts, language),
      from: clock(starts, language),
      until: ends && clock(ends, language),
      place,
      map,
      wear,
      words,
    })),
    notes: notes.map(({ id, title, words }) => ({ id, title, words })),
  };
}

export type Plan = Awaited<ReturnType<typeof readPlan>>;
