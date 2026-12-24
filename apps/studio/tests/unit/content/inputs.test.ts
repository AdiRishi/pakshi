import type { Fields, Values } from "@pakshi/staff";
import { expect, it } from "vitest";

import { decode, encode, findProblems } from "../../../src/content/inputs.ts";

const fields = {
  title: { type: "text", localized: true, required: true },
  distance: { type: "number" },
  dogsWelcome: { type: "boolean" },
  leader: { type: "reference", collection: "leaders" },
  helpers: { type: "reference", collection: "leaders", many: true },
  summary: { type: "richText" },
  timetable: { type: "richText" },
  access: { type: "group", fields: { train: { type: "text" }, stepFree: { type: "boolean" } } },
  body: { type: "blocks", blocks: { stop: { name: { type: "text", required: true } } } },
} satisfies Fields;

it("sends back every value the author left alone, also what the editor cannot show", () => {
  const walk: Values = {
    title: "Harbour Loop",
    distance: 8.5,
    dogsWelcome: true,
    leader: "maya",
    helpers: ["tom", "ana"],
    summary: {
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: "An easy morning." }] }],
    },
    timetable: { type: "doc", content: [{ type: "table", content: [] }] },
    access: { train: "Harbour Street", stepFree: false },
    body: [
      { id: "market", type: "stop", data: { name: "Fish market" } },
      { id: "area", type: "removedByTheSite", data: { zoom: 4 } },
    ],
  };
  expect(encode(decode(fields, walk))).toEqual(walk);
});

it("refuses a draft that would lose what was typed, and an incomplete one only when publishing", () => {
  const inputs = decode(fields, { distance: 8, body: [{ type: "stop", data: {} }] });
  expect(findProblems(inputs, false).size).toBe(0);
  expect([...findProblems(inputs, true)]).toEqual([
    ["title", "required"],
    ["body.0.data.name", "required"],
  ]);
  const { distance } = inputs;
  if (distance?.type !== "number") throw new Error("Not a number field.");
  const mistyped = { ...inputs, distance: { ...distance, value: "about 8" } };
  expect([...findProblems(mistyped, false)]).toEqual([["distance", "number"]]);
});
