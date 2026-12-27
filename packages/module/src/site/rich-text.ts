import type { StoredImage } from "@repo/definition/wire";

import type { ValueObject } from "./value.ts";
import type { RichTextValue } from "./values.ts";

export type RichTextMark =
  | { readonly type: "bold" | "italic" }
  | { readonly type: "link"; readonly attrs: { readonly href: string } };

type StoredBlocks = Record<string, ValueObject>;

type Holder<Type extends string, Blocks extends object> = {
  readonly type: Type;
  readonly content?: readonly RichTextNode<Blocks>[];
};

/** One part of a formatted text, as TipTap keeps it. */
export type RichTextNode<Blocks extends object = StoredBlocks> =
  | Holder<"paragraph" | "blockquote" | "bulletList" | "listItem" | "table" | "tableRow", Blocks>
  | (Holder<"tableHeader" | "tableCell", Blocks> & {
      readonly attrs?: { readonly colspan?: number; readonly rowspan?: number };
    })
  | (Holder<"heading", Blocks> & { readonly attrs: { readonly level: 2 | 3 } })
  | (Holder<"orderedList", Blocks> & { readonly attrs?: { readonly start?: number } })
  | { readonly type: "text"; readonly text: string; readonly marks?: readonly RichTextMark[] }
  | { readonly type: "hardBreak" | "horizontalRule" }
  | { readonly type: "image"; readonly attrs: { readonly image: StoredImage } }
  | RichTextBlock<Blocks>;

/** One of the field's own `blocks`, between two paragraphs. */
interface RichTextBlock<Blocks extends object> {
  readonly type: "block";
  readonly attrs: {
    [K in keyof Blocks]: {
      readonly id: string;
      readonly block: K;
      readonly values: Omit<Blocks[K], "id">;
    };
  }[keyof Blocks];
}

export type RichTextDocument<Blocks extends object = StoredBlocks> = Holder<"doc", Blocks>;

/** What a `RichTextValue` really holds. */
export interface StoredRichText<
  Blocks extends object = StoredBlocks,
> extends RichTextValue<Blocks> {
  readonly document: RichTextDocument<Blocks>;
}
