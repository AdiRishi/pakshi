import { type Said, readerOf } from "@repo/definition/texts";

import { partsOfPlace, type Place, type PlacePart } from "./address.ts";
import { readPlace } from "./form.ts";
import { forVisitors } from "./texts/index.ts";
import { placeForm } from "./world.ts";

export interface WrongPart {
  readonly part: PlacePart | "country";
  /** What it is called in that country, in English, such as "PIN code". */
  readonly label: string;
  /** For whoever filled it in. */
  readonly says: Said;
  /** For whoever wrote the code. It follows the name of the part. */
  readonly why: string;
}

interface CheckedPlace {
  readonly place: Place;
  readonly wrong: readonly WrongPart[];
}

const english = readerOf("en", {});

/**
 * Reads an address for any country: its parts as the post there writes them, and what is wrong with
 * it. `readPlace` does the same for a page, which knows one country and the language of its reader.
 */
export function readAnywhere(typed: Place): CheckedPlace {
  const form = placeForm(typed.country, english);
  if (!form)
    return {
      place: typed,
      wrong: [
        {
          part: "country",
          label: forVisitors.in(english)("country"),
          says: forVisitors.said(typed.country ? "regionWrong" : "missing"),
          why: typed.country
            ? `can't be "${typed.country}". Use the code of a country, as in "GB" or "IN".`
            : 'is required. Use the code of a country, as in "GB" or "IN".',
        },
      ],
    };
  const { place, mistakes } = readPlace(form, typed);
  const example = form.postcode?.example ?? "";
  const wrong = partsOfPlace.flatMap((part): readonly WrongPart[] => {
    if (mistakes[part] === undefined) return [];
    const label = form.labels[part];
    const value = place[part];
    if (!value)
      return [
        { part, label, says: forVisitors.said("missing"), why: `is required in ${form.country}.` },
      ];
    return part === "postcode"
      ? [
          {
            part,
            label,
            says: forVisitors.said("postcodeWrong", { example }),
            why: `can't be "${value}" in ${form.country}. It should look like "${example}".`,
          },
        ]
      : [
          {
            part,
            label,
            says: forVisitors.said("regionWrong"),
            why: `can't be "${value}" in ${form.country}. Use a code, as in "${form.regions[0]?.code ?? ""}".`,
          },
        ];
  });
  return { place, wrong };
}
