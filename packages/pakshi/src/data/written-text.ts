import { wordsIn } from "@repo/definition/wire";
import { htmlOf, readHtml } from "@repo/formatted-text";
import { refuseText, type WrittenText } from "@repo/module/site";

/**
 * Formatted text from HTML, such as an article from a feed. It keeps headings, lists, quotes, tables,
 * bold, italic and links. Of what a formatted text can't hold, such as a form, it keeps the words.
 */
export function html(text: string): WrittenText {
  const document = readHtml(text);
  const written = { type: "rich-text", plain: wordsIn(document), document } as const;
  return refuseText(written, "This is formatted text. Use .plain, or show it with <RichText>.");
}

/** Formatted text from Markdown, for a record, a default or `<RichText>`. */
export const markdown = (text: string): WrittenText => html(htmlOf(text));
