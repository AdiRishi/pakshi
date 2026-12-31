import { assert, expect, it } from "vitest";

import { asEditor, openSite } from "../site.ts";

const document = {
  language: "en",
  subject: "",
  parts: [{ heading: "" }, { text: "  Meet in Hall B.\n" }, { button: { label: "Map", url: "" } }],
};

it("reopens an unfinished email exactly as the editor left it without queuing a delivery", async () => {
  const site = await openSite();
  const saved = await site.asStaff("email.save_draft", { expected: null, document }, asEditor);
  const opened = await site.asStaff("email.open_draft", { id: saved.id }, asEditor);
  expect(opened).toMatchObject({ ...saved, document, createdBy: "edda", updatedBy: "edda" });
  expect(site.queue).toEqual([]);
});

it("rejects forged authors, unsupported content and oversized documents without changing the draft", async () => {
  const site = await openSite();
  const expected = await site.asStaff("email.save_draft", { expected: null, document }, asEditor);
  for (const change of [
    { createdBy: "olga" },
    { expected: null, id: expected.id },
    { document: { ...document, to: "reader@home.example" } },
    { document: { ...document, language: "fr" } },
    {
      document: {
        ...document,
        parts: [{ picture: { file: null, alt: "Map", url: "https://images.example/map.png" } }],
      },
    },
    { document: { ...document, parts: [{ text: "Hello", html: "<b>Hello</b>" }] } },
    { document: { ...document, parts: Array.from({ length: 101 }, () => ({ text: "" })) } },
    { document: { ...document, parts: [{ text: "é".repeat(50_000) }] } },
  ] as const) {
    expect(
      await site.ask("email.save_draft", { expected, document, ...change }, asEditor),
    ).toMatchObject({
      refused: { code: "invalid" },
    });
  }
  expect(await site.asStaff("email.drafts", {}, asEditor)).toMatchObject([expected]);
});

it("pages summaries without skipping drafts saved in the same millisecond", async () => {
  const clock = { now: Date.UTC(2027, 0, 5, 9) };
  const site = await openSite({ clock });
  const create = () => site.asStaff("email.save_draft", { expected: null, document }, asEditor);
  const original = await create();
  const ids: string[] = [];
  for (let n = 0; n < 100; n++) ids.push((await create()).id);
  clock.now++;
  const latest = await site.asStaff(
    "email.save_draft",
    {
      expected: original,
      document: { ...document, subject: "Rehearsal" },
    },
    asEditor,
  );
  const first = await site.asStaff("email.drafts", {}, asEditor);
  expect(first).toHaveLength(100);
  expect(first[0]).toEqual({
    ...latest,
    updatedAt: clock.now,
    createdBy: "edda",
    updatedBy: "edda",
    language: "en",
    subject: "Rehearsal",
  });
  const last = first.at(-1);
  assert.isDefined(last);
  const before = { updatedAt: last.updatedAt, id: last.id };
  const rest = await site.asStaff("email.drafts", { before }, asEditor);
  expect(rest).toHaveLength(1);
  expect([...first, ...rest].map(({ id }) => id)).toEqual([
    original.id,
    ...ids.toSorted().reverse(),
  ]);
});
