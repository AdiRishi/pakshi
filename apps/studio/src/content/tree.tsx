import type { Fields } from "@repo/definition";

import { readText, type Values } from "../fields/values.ts";
import { useWords } from "../i18n/words.ts";
import { ownPart } from "./differences.tsx";
import type { Opened } from "./draft.ts";
import { words } from "./editor-words.ts";

interface TreeOptions {
  fields: Fields;
  /** What somebody writes, in one language. */
  values: Values;
  opened: Pick<Opened, "tree" | "addresses"> | undefined;
  language: string;
}

/** What the fields of a page have to know about the pages above and below it. */
export function useTree({ fields, values, opened, language }: TreeOptions) {
  const text = useWords(words);
  const nested = Object.entries(fields).flatMap(([name, field]) =>
    field.kind === "slug" && field.under !== undefined ? [{ name, field, under: field.under }] : [],
  )[0];
  if (!nested || !opened?.tree) return { addressAbove: "", noteAt: () => null };
  const { name, field, under } = nested;
  const { above, below } = opened.tree;
  const parent = readText(values[under]) ?? null;
  const slug = readText(values[name]);
  const current = opened.addresses.find(
    (one) => one.isCurrent && one.field === name && (one.language ?? language) === language,
  )?.slug;
  const isElsewhere = parent !== above;
  const before = current?.slice(0, current.lastIndexOf("/") + 1);
  const moved = [
    ...(isElsewhere ? [under] : []),
    ...(current !== undefined && slug !== undefined && slug !== ownPart(field, current)
      ? [name]
      : []),
  ];
  return {
    addressAbove: parent === null ? "" : isElsewhere ? "…/" : (before ?? "…/"),
    /** Stands below the field at this path, once somebody has changed it. */
    noteAt: (path: string) =>
      below > 0 && moved.includes(path) ? (
        <p className="font-medium">{text.moveAlong(below)}</p>
      ) : null,
  };
}
