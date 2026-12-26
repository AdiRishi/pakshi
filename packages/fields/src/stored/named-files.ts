import type { Json } from "@repo/definition/wire";
import { publicIdIn } from "@repo/files";

import { changeLinks, changeParts, linkedFile, linkedFiles, partsIn } from "../text/rich-text.ts";
import { textOf } from "./scalars.ts";
import { type Stored, storedInside, type StoredValue } from "./values.ts";

/** What a key such as `photo:image` says that its value is. */
const kindIn = (key: string) => key.split(":")[1] ?? "";
const firstOf = (value: Json) => textOf(Array.isArray(value) ? value[0] : value);

const documentOf = (value: Json) => (Array.isArray(value) ? (value[0] ?? null) : null);

/** Whether the value under this key can name files. */
export const canNameFiles = (key: string) =>
  ["image", "file", "transcript", "link", "richText", "list", "blocks", "group"].includes(
    kindIn(key),
  );

/**
 * The IDs of all files that some stored values name. It reads the keys and asks no definition, so
 * that a release never lets go of the files of a field that only another release knows.
 */
export function namedFiles(stored: Stored): readonly string[] {
  const all = Object.entries(stored).flatMap(([key, value]): readonly string[] => {
    if (value === null) return [];
    switch (kindIn(key)) {
      case "image":
      case "transcript":
      case "file":
        return [firstOf(value)];
      case "link":
        return [linkedFile(textOf(value))?.id ?? ""];
      case "richText":
        return [
          ...partsIn(documentOf(value)).flatMap((part) =>
            part.type === "image"
              ? [firstOf(part.attrs.image)]
              : namedFiles(storedInside(part.attrs.values)),
          ),
          ...linkedFiles(documentOf(value)),
        ];
      case "list":
      case "blocks":
      case "group":
        return (Array.isArray(value) ? value : []).flatMap((item: Json) =>
          namedFiles(storedInside(item)),
        );
      default:
        return [];
    }
  });
  return [...new Set(all.filter(Boolean))];
}

/** The addresses of files in the texts of some stored values, such as in one for a web address. */
export function addressesIn(stored: Stored): readonly string[] {
  return Object.entries(stored).flatMap(([key, value]): readonly string[] => {
    switch (kindIn(key)) {
      case "text":
        return publicIdIn(textOf(value)) === undefined ? [] : [textOf(value)];
      case "richText":
        return partsIn(documentOf(value)).flatMap((part) =>
          part.type === "block" ? addressesIn(storedInside(part.attrs.values)) : [],
        );
      case "list":
      case "blocks":
      case "group":
        return (Array.isArray(value) ? value : []).flatMap((item: Json) =>
          addressesIn(storedInside(item)),
        );
      default:
        return [];
    }
  });
}

/**
 * The same values with other links, in fields and in texts. A text keeps the words of one that gets
 * none.
 */
export const changeLinksIn = (
  stored: Stored,
  change: (link: string) => string | undefined,
): Stored => {
  const changed = (key: string, value: StoredValue): StoredValue => {
    if (value === null) return null;
    switch (kindIn(key)) {
      case "link":
        return change(textOf(value)) ?? null;
      case "richText": {
        const [document = null, ...rest]: readonly Json[] = Array.isArray(value) ? value : [];
        const inside = changeParts(document, ({ type, attrs }) =>
          type === "image"
            ? attrs
            : { ...attrs, values: changeLinksIn(storedInside(attrs.values), change) },
        );
        return [changeLinks(inside, change), ...rest];
      }
      case "list":
      case "blocks":
      case "group":
        return (Array.isArray(value) ? value : []).map((item: Json) =>
          changeLinksIn(storedInside(item), change),
        );
      default:
        return value;
    }
  };
  return Object.fromEntries(
    Object.entries(stored).map(([key, value]) => [key, changed(key, value)]),
  );
};

/** Every link in some stored values, in fields and in texts. */
export function linksWithin(stored: Stored): readonly string[] {
  const links: string[] = [];
  changeLinksIn(stored, (link) => {
    links.push(link);
    return link;
  });
  return links;
}

/** The same values without these files. A text loses their pictures, and a field is empty. */
export function withoutFiles(stored: Stored, gone: ReadonlySet<string>): Stored {
  const clean = (key: string, value: StoredValue): StoredValue => {
    if (value === null) return null;
    switch (kindIn(key)) {
      case "image":
      case "transcript":
      case "file":
        return gone.has(firstOf(value)) ? null : value;
      case "link":
        return gone.has(linkedFile(textOf(value))?.id ?? "") ? null : value;
      case "richText": {
        const [document = null, ...rest]: readonly Json[] = Array.isArray(value) ? value : [];
        const cleaned = changeParts(document, ({ type, attrs }) =>
          type === "image"
            ? gone.has(firstOf(attrs.image))
              ? undefined
              : attrs
            : { ...attrs, values: withoutFiles(storedInside(attrs.values), gone) },
        );
        const unlinked = changeLinks(cleaned, (link) =>
          gone.has(linkedFile(link)?.id ?? "") ? undefined : link,
        );
        return [unlinked, ...rest];
      }
      case "list":
      case "blocks":
      case "group":
        return (Array.isArray(value) ? value : []).map((item: Json) =>
          withoutFiles(storedInside(item), gone),
        );
      default:
        return value;
    }
  };
  return Object.fromEntries(Object.entries(stored).map(([key, value]) => [key, clean(key, value)]));
}
