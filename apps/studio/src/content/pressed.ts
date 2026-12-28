import { blockLabelOf, labelOf, type Fields } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import * as z from "zod/mini";

import {
  readImage,
  readItems,
  readObject,
  readRichText,
  readText,
  type Values,
} from "../fields/values.ts";

export const Pressed = z.union([
  z.object({ pakshi: z.literal("pressed"), field: z.array(z.string()) }),
  z.object({
    pakshi: z.literal("pressed"),
    texts: z.array(z.string()),
    image: z.nullable(z.string()),
  }),
]);

interface Target {
  readonly path: string;
  readonly keys: readonly string[];
  readonly label: string;
  readonly text?: string;
  readonly private?: boolean;
  readonly direct?: string;
  readonly image?: string;
}

const plain = (text: string) => text.replaceAll(/\s+/gu, " ").trim().toLowerCase();

/** Tiptap counts both images and site blocks when it names a nested field. */
function partsIn(value: Json): Values[] {
  const node = readObject(value);
  if (!node) return [];
  if (node.type === "block" || node.type === "image") return [readObject(node.attrs) ?? {}];
  const children: readonly Json[] = Array.isArray(node.content) ? node.content : [];
  return children.flatMap(partsIn);
}

/** Studio displays positions, while a page identifies each item by its permanent ID. */
export function targetsIn(fields: Fields, values: Values, parent?: Target): Target[] {
  return Object.entries(fields).flatMap(([name, field]): Target[] => {
    if (
      field.kind === "privateLink" ||
      field.kind === "json" ||
      ("staff" in field && field.staff && field.staff !== "edit")
    )
      return [];
    const target = {
      private: Boolean(parent?.private || ("private" in field && field.private)),
      path: parent ? `${parent.path}.${name}` : name,
      keys: [...(parent?.keys ?? []), name],
      label: [parent?.label, labelOf(name, field)].filter(Boolean).join(" / "),
    };
    const value = values[name];
    const inside = (id: string, index: number, label: string) => ({
      private: target.private,
      path: `${target.path}.${index + 1}`,
      keys: [...target.keys, id],
      label: `${target.label} ${index + 1}${label ? " / " + label : ""}`,
    });
    switch (field.kind) {
      case "text": {
        const direct = readText(value) ?? "";
        return [{ ...target, text: plain(direct), ...(!target.private && { direct }) }];
      }
      case "select":
        return [{ ...target, text: plain(readText(value) ?? "") }];
      case "richText": {
        const rich = readRichText(value);
        const blocks = rich && field.blocks ? partsIn(rich.document) : [];
        return [
          { ...target, text: plain(rich?.plain ?? "") },
          ...blocks.flatMap((attrs, index) => {
            const type = readText(attrs.block);
            const id = readText(attrs.id);
            if (!type || !id) return [];
            return targetsIn(
              field.blocks?.[type] ?? {},
              readObject(attrs.values) ?? {},
              inside(id, index, blockLabelOf(field, type)),
            );
          }),
        ];
      }
      case "image":
        return [{ ...target, image: readImage(value)?.id ?? "" }];
      case "group":
        return targetsIn(field.fields, readObject(value) ?? {}, target);
      case "list":
      case "blocks": {
        const items = readItems(value);
        if (!items.length) return [target];
        return items.flatMap((item, index) => {
          const type = readText(item.type) ?? "";
          const fields = field.kind === "list" ? field.fields : field.types[type];
          const label = field.kind === "list" ? "" : blockLabelOf(field, type);
          return targetsIn(fields ?? {}, item, inside(item.id, index, label));
        });
      }
      default:
        return [target];
    }
  });
}

const unique = (matches: readonly Target[]) =>
  matches.length === 1 ? matches[0]?.path : undefined;

export function placeOf(
  pressed: z.infer<typeof Pressed>,
  fields: Fields,
  values: Values,
  entry: { id: string; language: string },
) {
  const targets = targetsIn(fields, values);
  if ("field" in pressed) {
    const [id, language, ...keys] = pressed.field;
    if (id !== entry.id || language !== entry.language) return undefined;
    return unique(
      targets.filter(
        (target) =>
          keys.length === target.keys.length &&
          keys.every((key, index) => key === target.keys[index]),
      ),
    );
  }
  const { texts, image } = pressed;
  if (image !== null)
    return unique(targets.filter((leaf) => leaf.image && image.includes(leaf.image)));
  const written = targets.filter(({ text }) => text && text.length >= 3);
  const lines = texts.map(plain).filter((text) => text.length >= 3);
  for (const line of lines) {
    const exact = written.filter(({ text }) => text === line);
    if (exact.length) return unique(exact);
    const matches = written.filter(({ text }) => text?.includes(line));
    if (matches.length) return unique(matches);
  }
  return unique(written.filter(({ text }) => text && lines[0]?.includes(text)));
}
