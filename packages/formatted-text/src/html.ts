import { isSafeLink, type Json } from "@repo/definition/wire";
import { type DefaultTreeAdapterTypes, parseFragment } from "parse5";

type Html = DefaultTreeAdapterTypes.ChildNode;
type Element = DefaultTreeAdapterTypes.Element;

type Mark =
  | { readonly type: "bold" | "italic" }
  | { readonly type: "link"; readonly attrs: { readonly href: string } };
type Inline =
  | { readonly type: "text"; readonly text: string; readonly marks: readonly Mark[] }
  | { readonly type: "hardBreak" };
/** One part of a formatted text, as TipTap keeps it. */
type Block = {
  readonly type: string;
  readonly attrs?: { readonly [name: string]: Json };
  readonly content?: readonly (Block | Inline)[];
};

interface Reading {
  /**
   * The wire form of a picture, or `null` if there is none. It reports why itself. Without it, a
   * picture becomes its description, because only a file that was uploaded can be one. That links to
   * the picture, unless the picture was a link itself.
   */
  readonly pictureOf?: (source: string, alt: string) => Json;
  /** Hears of what formatted text can't hold, and that is left out. Without it, its words stay. */
  readonly report?: (mistake: string) => void;
}

/** What only looks different without them can go. These would take content with them. */
const refused = [
  {
    tags: ["form", "input", "select", "textarea", "button", "svg", "canvas", "math"],
    advice: "Take it out, or make a picture of it",
  },
  {
    tags: ["iframe", "video", "audio", "object", "embed", "script"],
    advice: "Take it out, or link to it",
  },
  { tags: ["pre"], advice: "Use <p>, with <br> between the lines" },
];
/** Nobody reads these as a part of the text. */
const unread = /^(?:script|style|noscript|template|svg|math|canvas|select|textarea|button)$/u;
const withoutContent = new Set(["style", "source", "link", "meta", "noscript", "template"]);

/** What a cell of a table can't hold. An old page that is made of tables has these in its cells. */
const notInCells =
  /^(?:table|h[1-6]|img|pre|form|iframe|video|audio|object|embed|input|svg|canvas|math)$/u;
/** The most columns or rows that a cell can take, because a page with a larger number is a mistake. */
const widestCell = 100;

/** Elements that stand inside a line. Every other one starts a new paragraph. */
const inline =
  /^(?:a|abbr|acronym|b|bdi|bdo|big|cite|code|data|del|dfn|em|font|i|ins|kbd|label|mark|q|s|samp|small|span|strike|strong|sub|sup|time|tt|u|var|wbr)$/u;
const headings = new Map([
  ["h1", 2],
  ["h2", 2],
  ["h3", 3],
  ["h4", 3],
  ["h5", 3],
  ["h6", 3],
]);

/** Whoever writes for people doesn't go deeper, and somebody who does would slow every page down. */
const mostNested = 10;
/** An old page can have its text in many tables and boxes. */
const mostElements = 100;
const holders = new Set(["ul", "ol", "blockquote", "table"]);

/** Shows something from another address, which is all that can be kept of it. */
const embeds = new Set(["iframe", "video", "audio", "object", "embed"]);

const isBox = (element: Element) =>
  element.tagName === "input" && attributeOf(element, "type") === "checkbox";

const attributeOf = ({ attrs }: Element, wanted: string) =>
  attrs.find(({ name }) => name === wanted)?.value ?? "";

/** Collapses the spaces of a line as a browser does, and drops a line without words. */
function tidyLine(line: readonly Inline[]) {
  const tidied: Inline[] = [];
  let isAfterSpace = true;
  for (const node of line) {
    if (node.type === "hardBreak") {
      if (tidied.length) tidied.push(node);
      isAfterSpace = true;
      continue;
    }
    const text = node.text
      .replaceAll(/[ \t\n\r\f]+/gu, " ")
      .slice(isAfterSpace && /^[ \t\n\r\f]/u.test(node.text) ? 1 : 0);
    if (!text) continue;
    tidied.push({ ...node, text });
    isAfterSpace = text.endsWith(" ");
  }
  for (let last = tidied.at(-1); last; last = tidied.at(-1)) {
    const text = last.type === "text" ? last.text.trimEnd() : "";
    tidied.pop();
    if (text && last.type === "text") {
      tidied.push({ ...last, text });
      break;
    }
  }
  return tidied;
}

const isInline = (node: Block | Inline): node is Inline =>
  node.type === "text" || node.type === "hardBreak";

/** What stands in some blocks as one line, with a space where another block starts. */
const lineIn = (nodes: readonly (Block | Inline)[]): readonly Inline[] =>
  nodes.flatMap((node, index): readonly Inline[] =>
    isInline(node)
      ? [node]
      : [
          ...(index ? [{ type: "text", text: " ", marks: [] } as const] : []),
          ...lineIn(node.content ?? []),
        ],
  );

/**
 * Everything that people read in a node, however deep it is, with a line for each block in it. It
 * goes through them one by one, because thousands of elements in each other would be too many calls.
 */
function linesOf({ tagName, childNodes }: Element) {
  let text = "";
  const left: (Html | "end")[] = unread.test(tagName) ? [] : childNodes.toReversed();
  for (let next = left.pop(); next !== undefined; next = left.pop()) {
    if (next === "end") text += "\n";
    else if ("value" in next) text += next.value;
    else if (!("tagName" in next) || unread.test(next.tagName)) continue;
    else if (next.tagName === "br") text += "\n";
    else if (inline.test(next.tagName)) left.push(...next.childNodes.toReversed());
    else {
      if (!text.endsWith("\n")) text += "\n";
      left.push("end", ...next.childNodes.toReversed());
    }
  }
  return text.split("\n");
}

function holdsMoreThanWords({ childNodes }: Element) {
  const left = [...childNodes];
  for (let next = left.pop(); next !== undefined; next = left.pop()) {
    if (!("tagName" in next)) continue;
    if (notInCells.test(next.tagName)) return true;
    left.push(...next.childNodes);
  }
  return false;
}

/** The rows of a table and not those of a table inside it. */
const rowsOf = ({ childNodes }: Element): readonly Element[] =>
  childNodes.flatMap((node) => {
    if (!("tagName" in node)) return [];
    return node.tagName === "tr"
      ? [node]
      : /^t(?:head|body|foot)$/u.test(node.tagName)
        ? rowsOf(node)
        : [];
  });
const cellsOf = ({ childNodes }: Element) =>
  childNodes.filter((node): node is Element => "tagName" in node && /^t[dh]$/u.test(node.tagName));
const spanOf = (cell: Element, name: "colspan" | "rowspan") => {
  const span = Number.parseInt(attributeOf(cell, name), 10);
  return span > 1 && span <= widestCell ? span : undefined;
};
/** A cell only has paragraphs, so each item of a list becomes one. */
const paragraphsIn = (blocks: readonly Block[]): readonly Block[] =>
  blocks.flatMap((block) =>
    block.type === "paragraph"
      ? [block]
      : paragraphsIn((block.content ?? []).filter((one): one is Block => !isInline(one))),
  );

type MakeLine = (content: readonly Inline[]) => Block;
const paragraph: MakeLine = (content) => ({ type: "paragraph", content });
const headingOf =
  (level: number): MakeLine =>
  (content) => ({ type: "heading", attrs: { level }, content });

/**
 * Turns the HTML of an article into formatted text as staff write it in Studio: paragraphs, two
 * levels of headings, lists, quotes, tables, pictures, bold, italic and links.
 */
export function readHtml(html: string, { pictureOf, report }: Reading = {}): Json {
  const once = new Set<string>();
  const reportOnce = (mistake: string) => {
    if (!once.has(mistake)) report?.(mistake);
    once.add(mistake);
  };
  const linkTo = (address: string, around: readonly Mark[]): readonly Mark[] =>
    isSafeLink(address)
      ? [
          ...around.filter(({ type }) => type !== "link"),
          { type: "link", attrs: { href: address } },
        ]
      : around;

  let depth = 0;
  let nested = 0;
  function marksOf(element: Element, around: readonly Mark[]): readonly Mark[] {
    const add = (mark: Mark) => [...around.filter(({ type }) => type !== mark.type), mark];
    switch (element.tagName) {
      case "b":
      case "strong":
        return add({ type: "bold" });
      case "i":
      case "em":
        return add({ type: "italic" });
      case "a": {
        const href = attributeOf(element, "href").trim();
        if (!href) return around;
        if (isSafeLink(href)) return add({ type: "link", attrs: { href } });
        reportOnce(`links to ${href}. Start the address with https:// or /.`);
        return around;
      }
      default:
        return around;
    }
  }

  /** `make` says what a line becomes that no other element holds. */
  function blocksIn(
    nodes: readonly Html[],
    around: readonly Mark[] = [],
    make = paragraph,
  ): readonly Block[] {
    const blocks: Block[] = [];
    let line: Inline[] = [];
    const endLine = () => {
      const content = tidyLine(line);
      if (content.length) blocks.push(make(content));
      line = [];
    };
    const addBlocks = (...added: readonly Block[]) => {
      endLine();
      blocks.push(...added);
    };

    const addAll = (all: readonly Html[], marks: readonly Mark[]) => {
      for (const node of all) {
        if (node.nodeName === "#text" && "value" in node)
          line.push({ type: "text", text: node.value, marks });
        if ("tagName" in node) addElement(node, marks);
      }
    };
    const addElement = (element: Element, marks: readonly Mark[]) => {
      const { tagName } = element;
      const isHolder = holders.has(tagName);
      if (depth < mostElements && !(isHolder && nested >= mostNested)) {
        depth += 1;
        nested += Number(isHolder);
        addWithin(element, marks);
        depth -= 1;
        nested -= Number(isHolder);
        return;
      }
      // The words of what is deeper stay, as one line.
      if (!inline.test(tagName)) endLine();
      line.push({ type: "text", text: linesOf(element).join(" "), marks });
      if (!inline.test(tagName)) endLine();
    };
    const addWithin = (element: Element, marks: readonly Mark[]) => {
      const { tagName, childNodes } = element;
      const advice = refused.find(({ tags }) => tags.includes(tagName))?.advice;
      const level = headings.get(tagName);
      if (advice !== undefined && report)
        reportOnce(`has a <${tagName}>, which formatted text can't hold. ${advice}.`);
      else if (isBox(element)) {
        const isTicked = element.attrs.some(({ name }) => name === "checked");
        line.push({ type: "text", text: isTicked ? "[x]" : "[ ]", marks });
      } else if (advice !== undefined) {
        const words = wordsIn(element, marks);
        if (words.length) addBlocks(...words);
      } else if (withoutContent.has(tagName)) return;
      else if (inline.test(tagName)) addAll(childNodes, marksOf(element, marks));
      else if (tagName === "br") line.push({ type: "hardBreak" });
      else if (tagName === "hr") addBlocks({ type: "horizontalRule" });
      else if (tagName === "img") {
        const [source, alt] = [attributeOf(element, "src"), attributeOf(element, "alt")];
        const image = pictureOf?.(source, alt) ?? null;
        if (image !== null) addBlocks({ type: "image", attrs: { image } });
        // One without a description says nothing, and may only count who reads this.
        else if (!pictureOf && alt.trim()) {
          const isLinked = marks.some(({ type }) => type === "link");
          line.push({ type: "text", text: alt, marks: isLinked ? marks : linkTo(source, marks) });
        }
      } else if (tagName === "ul" || tagName === "ol") addBlocks(...listOf(element, marks));
      else if (tagName === "blockquote") {
        const content = blocksIn(childNodes, marks);
        if (content.length) addBlocks({ type: "blockquote", content });
      } else if (tagName === "table") {
        if (!holdsMoreThanWords(element)) addBlocks(...tableOf(element, marks));
        else if (report)
          reportOnce(
            "has a <table> with a picture, a heading or another table in it. Formatted text only holds words in a table. Take it out, or make a picture of it.",
          );
        else addBlocks(...rowsIn(element, marks));
      } else addBlocks(...blocksIn(childNodes, marks, level ? headingOf(level) : make));
    };
    addAll(nodes, around);
    endLine();
    return blocks;
  }

  /** What stays of an element that formatted text can't hold. */
  function wordsIn(element: Element, marks: readonly Mark[]): readonly Block[] {
    const { tagName, childNodes } = element;
    if (tagName === "form") return blocksIn(childNodes, marks);
    if (tagName === "pre") {
      const lines = linesOf(element).map((one) => one.trimEnd());
      while (lines.at(-1) === "") lines.pop();
      if (!lines.length) return [];
      const content = lines.flatMap((text, index): readonly Inline[] => [
        ...(index ? [{ type: "hardBreak" } as const] : []),
        ...(text ? [{ type: "text", text, marks } as const] : []),
      ]);
      return [paragraph(content)];
    }
    if (!embeds.has(tagName)) return [];
    const inside = childNodes.find((node): node is Element => "tagName" in node);
    const address = [attributeOf(element, "src"), attributeOf(element, "data")]
      .concat(inside ? attributeOf(inside, "src") : "")
      .find(isSafeLink);
    if (address === undefined) return [];
    return [paragraph([{ type: "text", text: address, marks: linkTo(address, marks) }])];
  }

  function tableOf(element: Element, marks: readonly Mark[]): readonly Block[] {
    const all = rowsOf(element).map(cellsOf);
    const hasSpans = all.flat().some((cell) => spanOf(cell, "colspan") ?? spanOf(cell, "rowspan"));
    // A row without words can have a cell of the row above in it, and then it keeps the columns.
    const rows = all.filter(
      (cells) => hasSpans || cells.some((cell) => linesOf(cell).join("").trim()),
    );
    const columns = Math.max(0, ...rows.map(({ length }) => length));
    // One column is a box around a text.
    if (columns < 2) return rowsIn(element, marks);
    const caption = element.childNodes.flatMap((node) =>
      "tagName" in node && node.tagName === "caption" ? blocksIn(node.childNodes, marks) : [],
    );
    const empty: Block = { type: "tableCell", content: [{ type: "paragraph" }] };
    const content = rows.map((cells): Block => {
      const written = cells.map((cell): Block => {
        const [colspan, rowspan] = [spanOf(cell, "colspan"), spanOf(cell, "rowspan")];
        const attrs = { ...(colspan && { colspan }), ...(rowspan && { rowspan }) };
        const inside = paragraphsIn(blocksIn(cell.childNodes, marks));
        return {
          type: cell.tagName === "th" ? "tableHeader" : "tableCell",
          ...(Object.keys(attrs).length > 0 && { attrs }),
          content: inside.length ? inside : [{ type: "paragraph" }],
        };
      });
      const missing = hasSpans ? 0 : columns - cells.length;
      return {
        type: "tableRow",
        content: [...written, ...Array.from({ length: missing }, () => empty)],
      };
    });
    return [...caption, { type: "table", content }];
  }

  /** A line for each row of a table, with a bar between its cells. */
  function rowsIn(element: Element, marks: readonly Mark[]): readonly Block[] {
    return element.childNodes.flatMap((node): readonly Block[] => {
      if (!("tagName" in node)) return [];
      if (node.tagName === "caption") return blocksIn(node.childNodes, marks);
      if (node.tagName !== "tr") return rowsIn(node, marks);
      const cells = node.childNodes
        .filter((cell) => "tagName" in cell)
        .map((cell) => lineIn(blocksIn([cell], marks)));
      if (!cells.some(({ length }) => length)) return [];
      const line = cells.flatMap((cell, index) =>
        index ? [{ type: "text", text: " | ", marks } as const, ...cell] : cell,
      );
      return [paragraph(line)];
    });
  }

  function listOf(list: Element, marks: readonly Mark[]): readonly Block[] {
    const items = list.childNodes.flatMap((node): readonly Block[] => {
      // Old pages have lists directly inside lists.
      const content = blocksIn(
        "tagName" in node && node.tagName === "li" ? node.childNodes : [node],
        marks,
      );
      if (!content.length) return [];
      // An item starts with a paragraph, even if it is empty.
      const first = content[0]?.type === "paragraph" ? [] : [{ type: "paragraph" }];
      return [{ type: "listItem", content: [...first, ...content] }];
    });
    if (!items.length) return [];
    const start = Number.parseInt(attributeOf(list, "start"), 10) || 1;
    return list.tagName === "ol"
      ? [{ type: "orderedList", attrs: { start }, content: items }]
      : [{ type: "bulletList", content: items }];
  }

  return { type: "doc", content: blocksIn(parseFragment(html).childNodes) };
}
