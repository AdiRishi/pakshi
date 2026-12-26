import type { StoredImage } from "@repo/definition/wire";

import type { ValueObject } from "./value.ts";
import type { RichTextValue } from "./values.ts";

export type RichTextMark =
  | { readonly type: "bold" | "italic" }
  | { readonly type: "link"; readonly attrs: { readonly href: string } };

type Holder<Type extends string> = {
  readonly type: Type;
  readonly content?: readonly RichTextNode[];
};

/** One part of a formatted text, as TipTap keeps it. */
export type RichTextNode =
  | Holder<"paragraph" | "blockquote" | "bulletList" | "listItem" | "table" | "tableRow">
  | (Holder<"tableHeader" | "tableCell"> & {
      readonly attrs?: { readonly colspan?: number; readonly rowspan?: number };
    })
  | (Holder<"heading"> & { readonly attrs: { readonly level: 2 | 3 } })
  | (Holder<"orderedList"> & { readonly attrs?: { readonly start?: number } })
  | { readonly type: "text"; readonly text: string; readonly marks?: readonly RichTextMark[] }
  | { readonly type: "hardBreak" | "horizontalRule" }
  | { readonly type: "image"; readonly attrs: { readonly image: StoredImage } }
  | RichTextBlock;

/** One of the field's own `blocks`, between two paragraphs. */
interface RichTextBlock {
  readonly type: "block";
  readonly attrs: { readonly id: string; readonly block: string; readonly values: ValueObject };
}

export type RichTextDocument = Holder<"doc">;

/** What a `RichTextValue` really holds. */
export interface StoredRichText extends RichTextValue {
  readonly document: RichTextDocument;
}
