const blocks =
  "address, article, aside, blockquote, caption, dd, div, dl, dt, figure, h1, h2, h3, h4, h5, h6, hr, li, ol, p, pre, section, table, tbody, td, tfoot, th, thead, tr, ul";

/** What stands in a cell, as a paragraph for each block in it. */
function paragraphsIn(cell: Element) {
  const all: HTMLParagraphElement[] = [];
  let open: HTMLParagraphElement | undefined;
  const add = ({ childNodes }: Element) => {
    // A node leaves this list when it goes into a paragraph.
    const children = Array.from(childNodes);
    for (const child of children) {
      const element = child instanceof Element ? child : undefined;
      if (element && (element.matches(blocks) || element.querySelector(blocks))) {
        open = undefined;
        add(element);
        open = undefined;
        continue;
      }
      if (!open) all.push((open = cell.ownerDocument.createElement("p")));
      open.append(child);
    }
  };
  add(cell);
  return all.filter(({ textContent }) => textContent.trim());
}

/**
 * A cell only holds paragraphs, as in an import. The editor would end the table at a list, a heading
 * or another table in a cell, and go on with a second one below it.
 */
export function withPlainCells(html: string) {
  if (!/<table[\s>]/iu.test(html)) return html;
  const { body } = new DOMParser().parseFromString(html, "text/html");
  // What stands in another table goes with the cell around it.
  const cells = [...body.querySelectorAll("td, th")].filter(
    (cell) => !cell.parentElement?.closest("td, th"),
  );
  for (const cell of cells) cell.replaceChildren(...paragraphsIn(cell));
  return body.innerHTML;
}
