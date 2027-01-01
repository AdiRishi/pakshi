import { autoComplete, isNumber, type PlaceForm, type PlacePart } from "@repo/addresses";
import type { Reader } from "@repo/definition/texts";
import { formParts, html } from "@repo/pages";

interface PlaceInputs {
  /** What each part is called in the form. */
  readonly nameOf: (part: PlacePart) => string;
  readonly valueOf: (part: PlacePart) => string;
  readonly mistakeOf: (part: PlacePart) => string | undefined;
  /** For a browser that knows several addresses of somebody. */
  readonly kind?: "billing";
}

/** The inputs of an address, in the order of its country. */
export function placeInputs(
  { rows, labels, needs, regions, postcode }: PlaceForm,
  language: Reader,
  { nameOf, valueOf, mistakeOf, kind }: PlaceInputs,
) {
  const { input, select } = formParts(language);
  const write = (part: PlacePart) => {
    const about = {
      name: nameOf(part),
      label: labels[part],
      value: valueOf(part),
      error: mistakeOf(part),
      optional: !needs.includes(part),
      attributes: {
        autocomplete: kind ? `${kind} ${autoComplete[part]}` : autoComplete[part],
        inputmode: part === "postcode" && postcode && isNumber(postcode) && "numeric",
      },
    };
    return part === "region" && regions.length
      ? select({
          ...about,
          options: regions.map(({ code, name }) => ({ value: code, label: name })),
        })
      : input(about);
  };
  return rows.map((parts) => html`<div class="fields">${parts.map(write)}</div>`);
}
