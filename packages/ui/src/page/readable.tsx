import { definePrimitive, elements } from "@ui-sdk/core";
import { usePart, usePrimitive } from "@ui-sdk/react/primitive";
import type { ReactNode } from "react";

/** What belongs into one line, such as an item of an order with its amount. */
const rows = "[data-line], tr, li, dl > div";
const paragraphs = "p, address, h2, h3, legend";

/** What an agent hears of in another way, and what nobody sees. */
const skipped = [
  "[aria-hidden=true], [hidden], svg, style, title, iframe",
  "[data-agent-hidden], [data-agent-secret], [popover], dialog",
  "button:not(:has(> [data-count])), input, textarea, select, [contenteditable]",
  "[data-slot=field], [data-slot=data-table], [data-slot=board], [data-slot=week], [data-slot=text]",
].join(", ");

/** The texts in an element, one for each line that a person reads, without its own title. */
export function readLines(root: Element) {
  const title = root.getAttribute("aria-labelledby");
  const lines = new Map<Element, string[]>();
  const add = (element: Element, text: string | null | undefined) => {
    if (!text?.trim()) return;
    const line = element.closest(rows) ?? element.closest(paragraphs) ?? element;
    lines.set(line, [...(lines.get(line) ?? []), text.trim()]);
  };
  const walker = document.createTreeWalker(
    root,
    NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
    (node) =>
      node instanceof Element && (node.id === title || node.matches(skipped))
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_ACCEPT,
  );
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (node instanceof HTMLElement) add(node, node.dataset["count"]);
    else if (node.parentElement) add(node.parentElement, node.nodeValue);
  }
  return [...lines.values()].map((texts) => texts.join(", "));
}

/** Text that somebody only reads. An agent knows parts of ui-sdk and nothing else of a page. */
const text = definePrimitive({
  name: "text",
  state: () => ({}),
  api: (context) => ({
    lines: () =>
      elements(context, "root").flatMap(({ el }) =>
        readLines(el).map((label, at) => ({ value: String(at + 1), label })),
      ),
  }),
  slots: (slot) => ({ root: slot({ role: "group" }) }),
  agent: { actions: [], items: (api) => api.lines() },
});

interface ReadableProps {
  /** The ID of its title. */
  labelledBy: string;
  className?: string;
  children: ReactNode;
}

/** A part of a page whose texts an agent can read too. What is in another one belongs to that one. */
export const Readable = ({ labelledBy, className, children }: ReadableProps) =>
  usePart(
    usePrimitive(text, {}),
    "root",
    {},
    { "aria-labelledby": labelledBy, className, children },
    "section",
  );
