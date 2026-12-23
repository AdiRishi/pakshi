import { z } from "zod/mini";

const safeProtocols = new Set(["http:", "https:", "mailto:", "tel:"]);

export function isSafeHref(href: string) {
  if (!href || /[\s\\\p{Cc}]/u.test(href) || href.startsWith("//")) return false;
  const url = URL.parse(href);
  return url ? safeProtocols.has(url.protocol) : !/^[^/?#]*:/u.test(href);
}

/** Editors type "example.com" and "hello@example.com", which a browser would treat as paths. */
export function completeHref(text: string) {
  const typed = text.trim();
  if (/^[^\s/:@]+@[^\s/:@]+\.[^\s/:@]+$/u.test(typed)) return `mailto:${typed}`;
  const href = /^[^\s/:?#]+\.[^\s/:?#]/u.test(typed) ? `https://${typed}` : typed;
  return isSafeHref(href) ? href : undefined;
}

const Mark = z.discriminatedUnion("type", [
  z.object({ type: z.literal("bold") }),
  z.object({ type: z.literal("italic") }),
  z.object({
    type: z.literal("link"),
    attrs: z.object({ href: z.string().check(z.refine(isSafeHref)) }),
  }),
]);

const Inline = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("text"),
    text: z.string(),
    marks: z.exactOptional(z.array(Mark)),
  }),
  z.object({ type: z.literal("hardBreak") }),
]);
type Inline = z.infer<typeof Inline>;

type Block =
  | { type: "paragraph"; content?: Inline[] }
  | { type: "heading"; attrs: { level: 2 | 3 }; content?: Inline[] }
  | { type: "bulletList" | "blockquote" | "listItem"; content: Block[] }
  | { type: "orderedList"; attrs?: { start: number }; content: Block[] }
  | { type: "horizontalRule" };

const inline = z.exactOptional(z.array(Inline));
const Block: z.ZodMiniType<Block> = z.lazy(() =>
  z.discriminatedUnion("type", [
    z.object({ type: z.literal("paragraph"), content: inline }),
    z.object({
      type: z.literal("heading"),
      attrs: z.object({ level: z.literal([2, 3]) }),
      content: inline,
    }),
    z.object({
      type: z.literal(["bulletList", "blockquote", "listItem"]),
      content: z.array(Block),
    }),
    z.object({
      type: z.literal("orderedList"),
      attrs: z.exactOptional(z.object({ start: z.int() })),
      content: z.array(Block),
    }),
    z.object({ type: z.literal("horizontalRule") }),
  ]),
);

/**
 * The only formatting a site has to render. Parsing also drops attributes the editor adds for its
 * own use, such as a link's target.
 */
export const RichText = z.object({ type: z.literal("doc"), content: z.array(Block) });
export type RichText = z.infer<typeof RichText>;

function blockText(block: Block): string {
  switch (block.type) {
    case "paragraph":
    case "heading":
      return (block.content ?? [])
        .map((node) => (node.type === "text" ? node.text : "\n"))
        .join("");
    case "horizontalRule":
      return "";
    default:
      return block.content.map(blockText).join("\n");
  }
}

export function richTextToPlain(document: RichText) {
  return document.content.map(blockText).join("\n").trim();
}

function isBlankBlock(block: Block): boolean {
  return block.type === "paragraph" && !blockText(block).trim();
}

export function isBlankDocument(document: RichText) {
  return document.content.every(isBlankBlock);
}
