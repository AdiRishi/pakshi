import type { Json } from "@repo/definition/wire";

/** Values of fields are plain data, so two of them say the same if they have the same text. */
const textOf = <Value>(value: Value) =>
  JSON.stringify(value, (key, part: Json) => {
    if (!(part instanceof Object) || Array.isArray(part)) return part;
    // Only stored media have temporary URLs. A resource link can have its own ID too.
    const media =
      "id" in part &&
      (key === "$image" ||
        key === "$stored" ||
        key === "$transcript" ||
        ("name" in part &&
          (part.kind === "image" ||
            part.kind === "video" ||
            part.kind === "audio" ||
            part.kind === "document")));
    return Object.fromEntries(
      Object.entries(part)
        .filter(([name]) => name !== "url" || !media)
        .toSorted(([one], [other]) => one.localeCompare(other)),
    );
  });

export const isSame = <Value>(one: Value, other: Value) => textOf(one) === textOf(other);
