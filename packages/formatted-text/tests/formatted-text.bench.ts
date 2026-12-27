import { wordsIn } from "@repo/definition/wire";
import { expect, test } from "vitest";

import { htmlOf, readHtml } from "../src/index.ts";

test.for([100, 1_000, 5_000])(
  "imports %i pairs of unmatched Markdown marks",
  async (count, { bench }) => {
    const markdown = "*a **b ".repeat(count);
    const read = () => readHtml(htmlOf(markdown));
    expect(wordsIn(read())).toBe(markdown.trimEnd());
    await bench("Markdown import", read).run();
  },
);
