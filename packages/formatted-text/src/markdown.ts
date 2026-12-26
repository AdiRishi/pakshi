import { parse, Tokenizer } from "marked";

/** In more than this, `readHtml` only keeps the words. */
const mostNested = 10;
/** Letters that may be searched in vain, which takes about a tenth of a second. */
const mostInVain = 1_000_000;

/**
 * Reads Markdown in a time that doesn't grow with how odd it is. Lists, quotes and marks stay as they
 * were typed where too many are around them already, and also once too many of them had no end:
 * marked looks through the whole rest of the text for each.
 */
function careful() {
  let nested = 0;
  let inVain = 0;
  function limit<Token>(source: string, read: () => Token | undefined) {
    const isMark = /^[*_~]/u.test(source);
    if (nested >= mostNested || (isMark && inVain >= mostInVain)) return undefined;
    nested += 1;
    const token = read();
    nested -= 1;
    if (isMark && !token) inVain += source.length;
    return token;
  }
  return new (class extends Tokenizer {
    override list(source: string) {
      return limit(source, () => super.list(source));
    }
    override blockquote(source: string) {
      return limit(source, () => super.blockquote(source));
    }
    override emStrong(source: string, masked: string, before?: string) {
      return limit(source, () => super.emStrong(source, masked, before));
    }
    override del(source: string, masked: string, before?: string) {
      return limit(source, () => super.del(source, masked, before));
    }
  })();
}

/**
 * Markdown as HTML, which `readHtml` then reads. So tables, special letters and the HTML that people
 * write between their Markdown need no rules of their own.
 */
export const htmlOf = (markdown: string) =>
  parse(markdown, { async: false, gfm: true, tokenizer: careful() });
