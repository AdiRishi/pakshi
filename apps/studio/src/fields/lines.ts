import type { FieldDefinition } from "@repo/definition";
import type { Json, StoredImage } from "@repo/definition/wire";
import * as z from "zod/mini";

import {
  readImage,
  readObject,
  readRichText,
  readText,
  readTranscript,
  type Values,
} from "./values.ts";

/** Words that look the same and lead to the same place. */
export interface Run {
  readonly text: string;
  readonly isBold: boolean;
  readonly isItalic: boolean;
  /** Where a link leads. */
  readonly href?: string;
  /** Whether another version says something else here. */
  readonly isChanged?: boolean;
}

/** One line of a text, with everything about it that somebody can see. */
export type Line =
  | {
      readonly kind: "words";
      readonly as: "paragraph" | "heading" | "smallHeading" | "quote" | "bullet" | "number";
      /** How far a list is inside of others. */
      readonly depth: number;
      /** Its place in a numbered list. */
      readonly number?: number;
      readonly runs: readonly Run[];
    }
  | { readonly kind: "rule" }
  | { readonly kind: "image"; readonly image: StoredImage | undefined }
  | {
      readonly kind: "block";
      readonly id: string;
      readonly block: string;
      readonly values: Values;
    };
export type Words = Extract<Line, { kind: "words" }>;

const Node = z.object({
  type: z._default(z.string(), ""),
  text: z._default(z.string(), ""),
  attrs: z._default(z.record(z.string(), z.json()), {}),
  marks: z._default(
    z.array(z.object({ type: z.string(), attrs: z._default(z.record(z.string(), z.json()), {}) })),
    [],
  ),
  content: z._default(z.array(z.json()), []),
});
const nodesIn = (content: readonly Json[]) =>
  content.flatMap((one) => {
    const { data } = z.safeParse(Node, one);
    return data ? [data] : [];
  });

function runsIn(content: readonly Json[]): readonly Run[] {
  return nodesIn(content).flatMap(({ type, text, marks }): readonly Run[] => {
    const has = (name: string) => marks.some((mark) => mark.type === name);
    const href = readText(marks.find((mark) => mark.type === "link")?.attrs["href"]);
    const looks = {
      isBold: has("bold"),
      isItalic: has("italic"),
      ...(href !== undefined && { href }),
    };
    if (type === "hardBreak") return [{ text: "\n", isBold: false, isItalic: false }];
    return text ? [{ text, ...looks }] : [];
  });
}

interface Around {
  readonly as: Words["as"];
  readonly depth: number;
  readonly number?: number;
}

function linesIn(content: readonly Json[], around: Around): readonly Line[] {
  return nodesIn(content).flatMap(({ type, attrs, content: inside }): readonly Line[] => {
    const { depth } = around;
    switch (type) {
      case "paragraph":
        return [{ kind: "words", ...around, runs: runsIn(inside) }];
      case "heading":
        return [
          {
            kind: "words",
            as: attrs["level"] === 3 ? "smallHeading" : "heading",
            depth,
            runs: runsIn(inside),
          },
        ];
      case "horizontalRule":
        return [{ kind: "rule" }];
      case "image":
        return [{ kind: "image", image: readImage(attrs["image"]) }];
      case "block":
        return [
          {
            kind: "block",
            id: readText(attrs["id"]) ?? "",
            block: readText(attrs["block"]) ?? "",
            values: readObject(attrs["values"]) ?? {},
          },
        ];
      case "tableRow":
        return [
          {
            kind: "words",
            as: "paragraph",
            depth,
            runs: nodesIn(inside).flatMap(({ content: cell }, at) => {
              const said = linesIn(cell, around).flatMap((line) =>
                line.kind === "words" ? line.runs : [],
              );
              return at ? [{ text: " | ", isBold: false, isItalic: false }, ...said] : said;
            }),
          },
        ];
      case "blockquote":
        return linesIn(inside, { as: "quote", depth });
      case "bulletList":
        return linesIn(inside, { as: "bullet", depth: depth + 1 });
      case "orderedList":
        return inside.flatMap((item, at) =>
          linesIn([item], { as: "number", depth: depth + 1, number: at + 1 }),
        );
      default:
        return linesIn(inside, around);
    }
  });
}

const plain = (text: string): Line => ({
  kind: "words",
  as: "paragraph",
  depth: 0,
  runs: [{ text, isBold: false, isItalic: false }],
});

/** The lines of a formatted text. */
export function richLines(value: Json | undefined): readonly Line[] {
  const document = readRichText(value)?.document;
  return document === undefined ? [] : linesIn([document], { as: "paragraph", depth: 0 });
}

/** The lines of anything that somebody reads as a text, and nothing for another kind of value. */
export function linesOf({ kind }: FieldDefinition, value: Json | undefined) {
  if (kind === "text") return (readText(value) ?? "").split("\n").filter(Boolean).map(plain);
  if (kind === "transcript") return (readTranscript(value) ?? []).map(({ text }) => plain(text));
  return kind === "richText" ? richLines(value) : undefined;
}
