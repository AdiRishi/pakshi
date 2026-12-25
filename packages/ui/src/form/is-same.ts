import type { Json } from "@repo/definition/wire";

/** Values of fields are plain data, so two of them say the same if they have the same text. */
const textOf = <Value>(value: Value) =>
  JSON.stringify(value, (_, part: Json) =>
    part instanceof Object && !Array.isArray(part)
      ? Object.fromEntries(
          Object.entries(part)
            // The address of a private file is another one at every visit, and its id isn't.
            .filter(([name]) => name !== "url" || !("id" in part))
            .toSorted(([one], [other]) => one.localeCompare(other)),
        )
      : part,
  );

export const isSame = <Value>(one: Value, other: Value) => textOf(one) === textOf(other);
