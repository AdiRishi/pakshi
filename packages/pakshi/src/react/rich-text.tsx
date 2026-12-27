import { isSafeLink } from "@repo/definition/wire";
import type {
  RenderedBlock,
  RichTextMark,
  RichTextNode,
  RichTextValue,
  Simplify,
  StoredRichText,
} from "@repo/module/site";
import { Fragment, type ReactNode } from "react";

import { Image } from "./image.tsx";

type Renderers<Blocks extends object> = {
  readonly [K in keyof Blocks]: (block: RenderedBlock<Omit<Blocks[K], "id">>) => ReactNode;
};

/** Shows formatted text. If the field has `blocks`, say how each one looks. */
export function RichText<Blocks extends object>({
  value,
  className,
  blocks,
}: { value: RichTextValue<Blocks>; className?: string } & ({} extends Blocks
  ? { blocks?: undefined }
  : { blocks: Simplify<Renderers<Blocks>> })): ReactNode {
  // SAFETY: Pakshi keeps the document on every rich text value but hides it from site code.
  const { document } = value as StoredRichText<Blocks>;
  return <div className={className}>{showAll(document.content, blocks)}</div>;
}

const showAll = <Blocks extends object>(
  nodes: readonly RichTextNode<Blocks>[] = [],
  blocks?: Renderers<Blocks>,
) =>
  // Nodes stay in place in a read-only document, so their positions are stable keys.
  nodes.map((node, place) => <Fragment key={place}>{show(node, blocks)}</Fragment>);

function show<Blocks extends object>(
  node: RichTextNode<Blocks>,
  blocks?: Renderers<Blocks>,
): ReactNode {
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
      return blocks?.[block]?.({ ...values, id });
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
