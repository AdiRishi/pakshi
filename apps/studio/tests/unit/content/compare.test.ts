import type { Json } from "@repo/definition/wire";
import { expect, it } from "vitest";

import { changesIn, itemChanges } from "../../../src/content/compare.ts";
import { linesOf, richLines } from "../../../src/fields/lines.ts";

const word = (text: string, ...marks: Json[]) => ({ type: "text", text, marks });
const paragraph = (...content: Json[]) => ({ type: "paragraph", content });
const heading = (level: number, ...content: Json[]) => ({
  type: "heading",
  attrs: { level },
  content,
});
const picture = (alt: string) => ({
  type: "image",
  attrs: { image: { $image: { id: "a", alt } } },
});
const written = (...content: Json[]) =>
  richLines({ $text: { document: { type: "doc", content }, plain: "" } });
const leadingTo = (href: string) => ({ type: "link", attrs: { href } });

it("finds what looks different in a text whose words are the same", () => {
  const start = paragraph(word("Bring boots."));
  const link = (href: string) => paragraph(word("Pay "), word("on this page", leadingTo(href)));
  const pairs = [
    [link("https://school.example"), link("https://thief.example")],
    [heading(2, word("When")), heading(3, word("When"))],
    [paragraph(word("Not today")), paragraph(word("Not", { type: "bold" }), word(" today"))],
    [picture("A frog"), picture("A toad")],
  ] as const;
  for (const [before, now] of pairs) {
    const changes = changesIn(written(start, before, start), written(start, now, start));
    expect(changes).toEqual([{ before: written(before), now: written(now) }]);
  }
});

it("says that nothing looks different when only a space or the editor's own order changed", () => {
  const text = { kind: "text", multiline: true } as const;
  const lines = (value: string) => linesOf(text, value) ?? [];
  expect(changesIn(lines("Bring  boots. "), lines("Bring boots."))).toEqual([]);
  const cut = paragraph(word("Bring "), word("boots."));
  expect(changesIn(written(cut), written(paragraph(word("Bring boots."))))).toEqual([]);
});

it("tells a new item of a list from one that moved, changed or is gone", () => {
  const day = (id: string, hours: string) => ({ id, hours });
  const [monday, tuesday, friday] = [day("mon", "9-12"), day("tue", "9-17"), day("fri", "9-15")];
  const wednesday = day("wed", "9-17");
  const saturday = day("sat", "10-12");
  const later = day("tue", "10-17");
  const said = itemChanges(
    [monday, tuesday, wednesday, friday],
    [friday, later, wednesday, saturday],
  );
  expect(said.map(({ kind, now, before, places }) => [kind, (now ?? before)?.id, places])).toEqual([
    ["moved", "fri", [4, 1]],
    ["changed", "tue", [2, 2]],
    ["new", "sat", [0, 4]],
    ["gone", "mon", [1, 0]],
  ]);
});
