import { isSafeLink } from "@repo/definition/wire";
import type { RichTextMark, RichTextNode, StoredRichText, RichTextValue } from "@repo/module/site";
import { Fragment, type ReactNode } from "react";

import { Image } from "./image.tsx";

/** Shows formatted text. If the field has `blocks`, say how each one looks. */
export function RichText<Blocks extends object>(
  props: { value: RichTextValue<Blocks>; className?: string } & ({} extends Blocks
    ? { blocks?: undefined }
    : { blocks: { readonly [K in keyof Blocks]: (block: Blocks[K]) => ReactNode } }),
): ReactNode;
export function RichText({ value, className, blocks = {} }: WrittenProps) {
  // SAFETY: Only Pakshi makes a RichTextValue, and it always holds the document.
  const { document } = value as StoredRichText;
  return <div className={className}>{showAll(document.content, blocks)}</div>;
}

interface Blocks {
  readonly [name: string]: (block: never) => ReactNode;
}
interface WrittenProps {
  readonly value: RichTextValue;
  readonly className?: string;
  readonly blocks?: Blocks | undefined;
}

const showAll = (nodes: readonly RichTextNode[] = [], blocks: Blocks) =>
  // Nothing moves inside a text that is only shown, so the place of a node is its name.
  nodes.map((node, place) => <Fragment key={place}>{show(node, blocks)}</Fragment>);

function show(node: RichTextNode, blocks: Blocks): ReactNode {
  switch (node.type) {
    case "text":
      return (node.marks ?? []).reduce(showMark, node.text);
    case "hardBreak":
      return <br />;
    case "horizontalRule":
      return <hr />;
    case "image":
      return <Image image={node.attrs.image} />;
    case "block": {
      const { id, block, values } = node.attrs;
      // SAFETY: The compiler asked for each block of this field, with these values.
      return blocks[block]?.({ id, ...values } as never);
    }
    case "heading": {
      const Heading = `h${node.attrs.level}` as const;
      return <Heading>{showAll(node.content, blocks)}</Heading>;
    }
    case "paragraph":
      return <p>{showAll(node.content, blocks)}</p>;
    case "blockquote":
      return <blockquote>{showAll(node.content, blocks)}</blockquote>;
    case "bulletList":
      return <ul>{showAll(node.content, blocks)}</ul>;
    case "orderedList":
      return <ol start={node.attrs?.start}>{showAll(node.content, blocks)}</ol>;
    case "table":
      // On a phone, a wide table moves to the side by itself, and the page doesn't.
      return (
        <div style={{ overflowX: "auto" }}>
          <table>
            <tbody>{showAll(node.content, blocks)}</tbody>
          </table>
        </div>
      );
    case "tableRow":
      return <tr>{showAll(node.content, blocks)}</tr>;
    case "tableHeader":
    case "tableCell": {
      const Cell = node.type === "tableHeader" ? "th" : "td";
      const { colspan, rowspan } = node.attrs ?? {};
      return (
        <Cell colSpan={colspan} rowSpan={rowspan}>
          {showAll(node.content, blocks)}
        </Cell>
      );
    }
    case "listItem":
      return <li>{showAll(node.content, blocks)}</li>;
  }
}

function showMark(text: ReactNode, mark: RichTextMark) {
  if (mark.type === "link")
    return isSafeLink(mark.attrs.href) ? <a href={mark.attrs.href}>{text}</a> : text;
  return mark.type === "bold" ? <strong>{text}</strong> : <em>{text}</em>;
}
