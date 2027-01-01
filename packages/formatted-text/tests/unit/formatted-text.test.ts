import { wordsIn, type Json } from "@repo/definition/wire";
import { expect, test } from "vitest";

import { htmlOf, readHtml } from "../../src/index.ts";

const text = (words: string, ...marks: readonly Json[]) => ({ type: "text", text: words, marks });
const paragraph = (...content: readonly Json[]) => ({ type: "paragraph", content });
const doc = (...content: readonly Json[]) => ({ type: "doc", content });
const link = (href: string) => ({ type: "link", attrs: { href } });

test("imports a Markdown lesson with its heading, emphasis, link, list and quote", () => {
  const written = `# Summer school

Bring **a tanpura**, or [hire one](https://example.com/hire) & relax.

- राग *यमन*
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
            content: [paragraph(text("राग "), text("यमन", { type: "italic" }))],
          },
          { type: "listItem", content: [paragraph(text("Raag Bhairav"))] },
        ],
      },
      { type: "blockquote", content: [paragraph(text("Listen first."))] },
    ),
  );
});

test("keeps the caption and prices of an HTML table and pads the missing fee", () => {
  const written = `<table>
    <caption>Fees</caption>
    <tr><th>Class</th><th>Price</th></tr>
    <tr><td><b>Vocal</b></td><td><ul><li>£40</li><li>£30 for students</li></ul></td></tr>
    <tr><td></td><td></td></tr>
    <tr><td>Drums</td></tr>
  </table>`;
  const cell = (type: string, ...content: readonly Json[]) => ({ type, content });
  const row = (...content: readonly Json[]) => ({ type: "tableRow", content });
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
});

test("keeps a Markdown student fee in its column when the adult fee is blank", () => {
  const fees = `| Class | Adult | Student |
| --- | --- | --- |
| Vocal | | £30 |`;
  const read = readHtml(htmlOf(fees));
  expect(read).toHaveProperty("content.0.type", "table");
  expect(wordsIn(read)).toBe("Class | Adult | Student\nVocal |  | £30");
});

test("keeps a blank row under Monday so Tuesday starts in the day column", () => {
  const written = `<table>
    <tr><th>Day</th><th>From</th><th>To</th></tr>
    <tr><td rowspan="2">Mon</td><td>9:00</td><td><blockquote>10:00</blockquote><hr></td></tr>
    <tr><td></td><td></td></tr>
    <tr><td>Tue</td><td>11:00</td><td>12:00</td></tr>
  </table>`;
  const read = readHtml(written);
  expect(read).toHaveProperty("content.0.content.1.content.0.attrs.rowspan", 2);
  expect(wordsIn(read)).toBe("Day | From | To\nMon | 9:00 | 10:00\n | \nTue | 11:00 | 12:00");
});

test("preserves the text, line breaks and media links of a legacy HTML page", () => {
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

test("keeps where a linked picture leads when only its description can stay", () => {
  const tickets = link("https://tickets.example/may");
  const button = `<a href="https://tickets.example/may"><img src="/button.png" alt="Buy tickets"></a>`;
  expect(readHtml(button)).toEqual(doc(paragraph(text("Buy tickets", tickets))));
  expect(readHtml(htmlOf("[![Buy tickets](/button.png)](https://tickets.example/may)"))).toEqual(
    doc(paragraph(text("Buy tickets", tickets))),
  );
});

test("omits scripts and unsafe embeds and keeps unsafe links as plain text", () => {
  const written = `<script>alert(1)</script><p><a href="javascript:alert(1)" onclick="alert(1)">Click</a></p><iframe src="javascript:alert(1)"></iframe>`;
  expect(readHtml(written)).toEqual(doc(paragraph(text("Click"))));
  expect(readHtml(htmlOf("[Click](javascript:alert(1))"))).toEqual(doc(paragraph(text("Click"))));
});

function contentOf(node: Json): readonly Json[] {
  return node instanceof Object && "content" in node && Array.isArray(node.content)
    ? node.content
    : [];
}

function levelsOf(node: Json, type: string): number {
  const here = node instanceof Object && "type" in node && node.type === type;
  return Number(here) + Math.max(0, ...contentOf(node).map((child) => levelsOf(child, type)));
}

test.each([
  ["Markdown lists", "bulletList", () => htmlOf(`${"- ".repeat(500)}Hello`)],
  ["HTML lists", "bulletList", () => `${"<ul><li>".repeat(5_000)}Hello`],
  ["Markdown quotes", "blockquote", () => htmlOf(`${"> ".repeat(5_000)}Hello`)],
])("keeps ten levels of nested %s and the innermost words", (_name, type, source) => {
  const read = readHtml(source());
  expect(levelsOf(read, type)).toBe(10);
  expect(wordsIn(read)).toMatch(/Hello$/u);
});

test("imports the words inside deeply nested HTML containers as one paragraph", () => {
  expect(readHtml(`${"<div>".repeat(5_000)}Hello`)).toEqual(doc(paragraph(text("Hello"))));
});

test("keeps unmatched Markdown marks as literal text throughout a long document", () => {
  const written = "*a **b ".repeat(5_000);
  expect(wordsIn(readHtml(htmlOf(written)))).toBe(written.trimEnd());
});

test("shows which Markdown tasks are complete in plain text", () => {
  const read = readHtml(htmlOf("- [x] Paid\n- [ ] Sent"));
  expect(wordsIn(read)).toBe("[x] Paid\n[ ] Sent");
});

test("keeps the last word bold in a long manual full of names like site_name", () => {
  const section =
    "Set site_name, user_id, max_size and is_open before you *start* the **pump**. " +
    "Check water_level, flow_rate, pump_speed and tank_size before opening the outlet.\n\n";
  const manual = `${section.repeat(999)}Press **stop**.`;
  const paragraphs = contentOf(readHtml(htmlOf(manual)));
  expect(paragraphs).toHaveLength(1_000);
  expect(paragraphs.at(-1)).toEqual(
    paragraph(text("Press "), text("stop", { type: "bold" }), text(".")),
  );
});
