import type { Fields } from "@repo/definition";
import * as z from "zod/mini";

import {
  readImage,
  readItems,
  readObject,
  readRichText,
  readText,
  type Values,
} from "../fields/values.ts";

/** What the page of the website says about a press in it: the texts there from the inside out. */
export const Pressed = z.object({
  pakshi: z.literal("pressed"),
  texts: z.array(z.string()),
  image: z.nullable(z.string()),
});
type Pressed = z.infer<typeof Pressed>;

interface Leaf {
  readonly path: string;
  readonly text?: string;
  readonly image?: string;
}

/** The page can break lines elsewhere, and show a text in capitals. */
const plain = (text: string) => text.replaceAll(/\s+/gu, " ").trim().toLowerCase();

function leavesOf(fields: Fields, values: Values, prefix = ""): readonly Leaf[] {
  return Object.entries(fields).flatMap(([name, field]): readonly Leaf[] => {
    const path = prefix + name;
    const value = values[name];
    switch (field.kind) {
      case "text":
      case "select":
        return [{ path, text: plain(readText(value) ?? "") }];
      case "richText":
        return [{ path, text: plain(readRichText(value)?.plain ?? "") }];
      case "image":
        return [{ path, image: readImage(value)?.id ?? "" }];
      case "group":
        return leavesOf(field.fields, readObject(value) ?? {}, `${path}.`);
      case "list":
      case "blocks":
        return readItems(value).flatMap((item, index) => {
          const inside =
            field.kind === "list" ? field.fields : field.types[readText(item.type) ?? ""];
          return leavesOf(inside ?? {}, item, `${path}.${index + 1}.`);
        });
      default:
        return [];
    }
  });
}

/** Shorter ones are in half of all texts. */
const least = 3;

/** The path of the field that somebody pressed on the page, or nothing if it isn't from here. */
export function placeOf({ texts, image }: Pressed, fields: Fields, values: Values) {
  const leaves = leavesOf(fields, values);
  if (image !== null) return leaves.find((leaf) => leaf.image && image.includes(leaf.image))?.path;
  const written = leaves
    .flatMap(({ path, text = "" }) => (text.length < least ? [] : [{ path, text }]))
    .toSorted((one, other) => one.text.length - other.text.length);
  const pressed = texts.map(plain).filter((text) => text.length >= least);
  for (const text of pressed) {
    const found =
      written.find((leaf) => leaf.text === text) ??
      written.find((leaf) => leaf.text.includes(text));
    if (found) return found.path;
  }
  // The site can add words of its own, such as "By Meera".
  return written.findLast((leaf) => pressed[0]?.includes(leaf.text))?.path;
}
