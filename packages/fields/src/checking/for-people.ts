import type { Said } from "@repo/definition/texts";
import { staffRefusal, type Refusal } from "@repo/module/runtime";

import { forVisitors } from "../texts/index.ts";

export const saidAt = (place: string, why: Said) => forVisitors.said("at", { place, why });

/** What a refusal says to people. Its own message is for whoever wrote the site's code. */
export const saidTo = ({ message, says = message, problems = [] }: Refusal): Said =>
  problems.length
    ? {
        lines: problems.map(({ label, language, message: what, says: why = what }) =>
          language === undefined
            ? saidAt(label, why)
            : forVisitors.said("atIn", { place: label, language: { languages: [language] }, why }),
        ),
      }
    : says;

/** The same refusal for whoever clicked, without what the site's developer can do. */
export const forPeople = (refusal: Refusal) => {
  const { code, collection, fields, earlier, problems } = refusal;
  return staffRefusal(code, saidTo(refusal), {
    ...(collection !== undefined && { collection }),
    ...(fields && { fields }),
    ...(earlier && { earlier }),
    ...(problems && { problems }),
  });
};
