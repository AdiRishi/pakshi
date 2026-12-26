/** Text that is HTML already. Only `html` makes it, so everything else is escaped. */
export class Html {
  readonly text: string;
  constructor(text: string) {
    this.text = text;
  }
}

export type Part = Html | string | number | null | undefined | false | readonly Part[];

const entities = new Map([
  ["&", "&amp;"],
  ["<", "&lt;"],
  [">", "&gt;"],
  ['"', "&quot;"],
  ["'", "&#39;"],
]);

const isList = (part: Part): part is readonly Part[] => Array.isArray(part);

function render(part: Part): string {
  if (part === null || part === undefined || part === false) return "";
  if (part instanceof Html) return part.text;
  if (isList(part)) return part.map(render).join("");
  return String(part).replaceAll(/[&<>"']/gu, (sign) => entities.get(sign) ?? sign);
}

/**
 * Writes HTML. What stands in `${}` is text, unless `html` made it too. Put quotes around the value
 * of an attribute.
 */
export const html = (words: TemplateStringsArray, ...parts: readonly Part[]) =>
  new Html(String.raw({ raw: words }, ...parts.map(render)));

/** Attributes for an element. One that is `false` or `null` is left out, and `true` has no value. */
export const attributes = (all: {
  readonly [name: string]: string | number | boolean | null | undefined;
}) =>
  Object.entries(all).flatMap(([name, value]) => {
    if (value === false || value === null || value === undefined) return [];
    const written = new Html(` ${name}`);
    return value === true ? [written] : [html`${written}="${value}"`];
  });

/** A sentence with one part of it in bold, such as an address. */
export const inBold = (sentence: string, part: string) => {
  const at = part ? sentence.indexOf(part) : -1;
  if (at === -1) return html`${sentence}`;
  return html`${sentence.slice(0, at)}<strong>${part}</strong>${sentence.slice(at + part.length)}`;
};
