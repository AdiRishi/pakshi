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

test("keeps the words of what formatted text can't hold", () => {
  const written = `<table>
    <caption>Fees</caption>
    <tr><th>Class</th><th>Price</th></tr>
    <tr><td><b>Vocal</b></td><td>£40</td></tr>
  </table>
  <pre>Sa Re
Ga Ma</pre>
  <iframe src="https://video.example/1"></iframe>
  <p>See <img src="https://example.com/hall.jpg" alt="the hall">.<img src="https://ads.example/pixel.gif"></p>`;
  expect(readHtml(written)).toEqual(
    doc(
      paragraph(text("Fees")),
      paragraph(text("Class"), text(" | "), text("Price")),
      paragraph(text("Vocal", { type: "bold" }), text(" | "), text("£40")),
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
