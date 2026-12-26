import { wordsIn, type Json } from "@repo/definition/wire";
import { expect, test } from "vitest";

import { htmlOf, readHtml } from "../src/index.ts";

const text = (words: string, ...marks: readonly object[]) => ({ type: "text", text: words, marks });
const paragraph = (...content: readonly object[]) => ({ type: "paragraph", content });
const doc = (...content: readonly object[]) => ({ type: "doc", content });
const link = (href: string) => ({ type: "link", attrs: { href } });

test("reads Markdown as staff would write it in Studio", () => {
  const written = `# Summer school

Bring **a tanpura**, or [hire one](https://example.com/hire) & relax.

- Raag *Yaman*
- Raag Bhairav

> Listen first.`;
  expect(readHtml(htmlOf(written))).toEqual(
    doc(
      { type: "heading", attrs: { level: 2 }, content: [text("Summer school")] },
      paragraph(
        text("Bring "),
        text("a tanpura", { type: "bold" }),
        text(", or "),
        text("hire one", link("https://example.com/hire")),
        text(" & relax."),
      ),
      {
        type: "bulletList",
        content: [
          {
            type: "listItem",
            content: [paragraph(text("Raag "), text("Yaman", { type: "italic" }))],
          },
          { type: "listItem", content: [paragraph(text("Raag Bhairav"))] },
        ],
      },
      { type: "blockquote", content: [paragraph(text("Listen first."))] },
    ),
  );
});

test("keeps a table, with as many cells in each row", () => {
  const written = `<table>
    <caption>Fees</caption>
    <tr><th>Class</th><th>Price</th></tr>
    <tr><td><b>Vocal</b></td><td><ul><li>£40</li><li>£30 for students</li></ul></td></tr>
    <tr><td></td><td></td></tr>
    <tr><td>Drums</td></tr>
  </table>`;
  const cell = (type: string, ...content: readonly object[]) => ({ type, content });
  const row = (...content: readonly object[]) => ({ type: "tableRow", content });
  const read = readHtml(written);
  expect(read).toEqual(
    doc(paragraph(text("Fees")), {
      type: "table",
      content: [
        row(
          cell("tableHeader", paragraph(text("Class"))),
          cell("tableHeader", paragraph(text("Price"))),
        ),
        row(
          cell("tableCell", paragraph(text("Vocal", { type: "bold" }))),
          cell("tableCell", paragraph(text("£40")), paragraph(text("£30 for students"))),
        ),
        row(cell("tableCell", paragraph(text("Drums"))), cell("tableCell", { type: "paragraph" })),
      ],
    }),
  );
  expect(wordsIn(read)).toBe("Fees\nClass | Price\nVocal | £40 £30 for students\nDrums | ");
  const markdown = readHtml(htmlOf("| Class | Price |\n| --- | --- |\n| Vocal | £40 |"));
  expect(wordsIn(markdown)).toBe("Class | Price\nVocal | £40");
});

test("keeps the columns below a cell over several rows", () => {
  const written = `<table>
    <tr><th>Day</th><th>From</th><th>To</th></tr>
    <tr><td rowspan="2">Mon</td><td>9:00</td><td><blockquote>10:00</blockquote><hr></td></tr>
    <tr><td></td><td></td></tr>
    <tr><td>Tue</td><td>11:00</td><td>12:00</td></tr>
  </table>`;
  expect(wordsIn(readHtml(written))).toBe(
    "Day | From | To\nMon | 9:00 | 10:00\n | \nTue | 11:00 | 12:00",
  );
});

test("keeps the words of what formatted text can't hold", () => {
  const written = `<table>
    <tr><td><h2>An old page</h2></td><td><img src="https://ads.example/pixel.gif">Made of tables</td></tr>
  </table>
  <pre>Sa Re<br>Ga <a href="/ma">Ma</a></pre>
  <iframe src="https://video.example/1"></iframe>
  <p>See <img src="https://example.com/hall.jpg" alt="the hall">.<img src="https://ads.example/pixel.gif"></p>`;
  expect(readHtml(written)).toEqual(
    doc(
      paragraph(text("An old page"), text(" | "), text("Made of tables")),
      paragraph(text("Sa Re"), { type: "hardBreak" }, text("Ga Ma")),
      paragraph(text("https://video.example/1", link("https://video.example/1"))),
      paragraph(text("See "), text("the hall", link("https://example.com/hall.jpg")), text(".")),
    ),
  );
});

test("lets nothing through that could run code", () => {
  const written = `<script>alert(1)</script><p><a href="javascript:alert(1)" onclick="alert(1)">Click</a></p><iframe src="javascript:alert(1)"></iframe>`;
  expect(readHtml(written)).toEqual(doc(paragraph(text("Click"))));
  expect(readHtml(htmlOf("[Click](javascript:alert(1))"))).toEqual(doc(paragraph(text("Click"))));
});

const depthOf = (node: Json): number =>
  node instanceof Object ? 1 + Math.max(0, ...Object.values(node).map(depthOf)) : 0;
/** What some HTML shows, and how long it took to find that out. */
const measure = (read: () => string) => {
  const started = performance.now();
  const document = readHtml(read());
  return {
    shown: JSON.stringify(document),
    depth: depthOf(document),
    took: performance.now() - started,
  };
};

test.each([
  ["a short text from a visitor", () => htmlOf(`${"- ".repeat(500)}Hello`)],
  ["lists that once were too deep", () => `${"<ul><li>".repeat(5_000)}Hello`],
  ["quotes that once were too deep", () => htmlOf(`${"> ".repeat(5_000)}Hello`)],
  ["boxes that once were too deep", () => `${"<div>".repeat(5_000)}Hello`],
])("keeps the words of %s, and only ten levels", (_name, read) => {
  const { shown, depth } = measure(read);
  expect(shown).toContain("Hello");
  // Each list has two levels in a document, and each level is a node in the content of another.
  expect(depth).toBeLessThan(60);
});

test("reads marks without an end in less than a second", () => {
  // It took 26 seconds, and a visitor could send it.
  expect(measure(() => htmlOf("*a **b ".repeat(5_000))).took).toBeLessThan(1_000);
});

test("keeps the boxes of a list of tasks", () => {
  const read = readHtml(htmlOf("- [x] Paid\n- [ ] Sent"));
  expect(JSON.stringify(read)).toMatch(/\[x\].*Paid.*\[ \].*Sent/u);
});

test("keeps the last bold word of a long manual with names such as site_name", () => {
  const part = "Set site_name, user_id, max_size and is_open before you *start* the **pump**.\n\n";
  const read = JSON.stringify(readHtml(htmlOf(part.repeat(2_000))));
  expect(read).not.toContain("**");
});
