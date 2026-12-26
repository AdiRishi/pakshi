import { parse } from "marked";

/**
 * Markdown as HTML, which `readHtml` then reads. So tables, special letters and the HTML that people
 * write between their Markdown need no rules of their own.
 */
export const htmlOf = (markdown: string) => parse(markdown, { async: false, gfm: true });
