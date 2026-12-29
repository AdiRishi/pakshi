import type { Fields } from "@repo/definition";
import { StaffCallFailed } from "@repo/staff-client";
import { expect, it, onTestFinished } from "vitest";

import { Draft } from "../../../src/content/draft.ts";
import { opened, stateAt, type Submission } from "./entry.ts";

const fields: Fields = {
  sections: {
    kind: "list",
    fields: { heading: { kind: "text", translated: true }, year: { kind: "number" } },
  },
};
const old = { id: "old", year: 1904 };
const hall = { id: "hall", year: 2027 };
const english = [
  { ...old, heading: "Then" },
  { ...hall, heading: "Our hall" },
];
const french = [
  { ...old, heading: "Avant" },
  { ...hall, heading: "Notre salle" },
];

function edit() {
  const first = opened(stateAt(1), { sections: english }, { sections: french });
  const submitted: Submission[] = [];
  let lost = false;
  let latest = first;
  const draft = new Draft(
    {
      open: async () => latest,
      save: async (input) => {
        submitted.push(input);
        const state = stateAt(Number(input.revision) + 1);
        latest = opened(state, { sections: english }, input.values);
        if (lost) {
          lost = false;
          throw new StaffCallFailed("Offline");
        }
        return state;
      },
      fields,
      start: {},
      firstLanguage: "en",
      onSaved: () => {},
    },
    first,
  );
  onTestFinished(draft.stop);
  return {
    draft,
    submitted,
    loseReply: () => {
      lost = true;
    },
  };
}

it("adds a shared section with French captions without overwriting English", async () => {
  const { draft, submitted } = edit();
  draft.write("sections", "fr", [
    { id: "visit", year: 2028, heading: "Venir" },
    { ...old, heading: "Jadis" },
    { ...hall, heading: "Salle" },
  ]);
  expect(await draft.save()).toBe(true);
  expect(submitted).toMatchObject([
    {
      revision: "1",
      language: "fr",
      values: {
        sections: [
          { id: "visit", year: 2028, heading: "Venir" },
          { id: "old", year: 1904, heading: "Jadis" },
          { id: "hall", year: 2027, heading: "Salle" },
        ],
      },
    },
  ]);
});

it("applies French edits to the reordered sections and keeps the new English section", async () => {
  const { draft, submitted } = edit();
  draft.write("sections", "fr", [
    { ...old, year: 1905, heading: "Jadis" },
    { ...hall, heading: "Notre salle" },
  ]);
  const visit = { id: "visit", year: 2028 };
  draft.receive(
    opened(
      stateAt(2),
      {
        sections: [
          { ...hall, year: 2028, heading: "Our new hall" },
          { ...old, heading: "Then" },
          { ...visit, heading: "Visit us" },
        ],
      },
      {
        sections: [
          { ...hall, year: 2028, heading: "Notre salle" },
          { ...old, heading: "Avant" },
          { ...visit, heading: null },
        ],
      },
    ),
  );
  expect(await draft.save()).toBe(true);
  expect(submitted).toMatchObject([
    {
      revision: "2",
      language: "fr",
      values: {
        sections: [
          { id: "hall", year: 2028, heading: "Notre salle" },
          { id: "old", year: 1905, heading: "Jadis" },
          { id: "visit", year: 2028, heading: null },
        ],
      },
    },
  ]);
});

it("asks before dropping a French edit when a colleague removes its section", async () => {
  const { draft, submitted } = edit();
  draft.write("sections", "fr", [
    { ...old, heading: "Avant" },
    { ...hall, heading: "La nouvelle salle" },
  ]);
  draft.receive(
    opened(stateAt(2), { sections: english.slice(0, 1) }, { sections: french.slice(0, 1) }),
  );
  expect(await draft.save()).toBe(false);
  expect(draft.read().clash).toEqual({ by: "Olga", keys: ["shared/sections"] });
  expect(submitted).toEqual([]);
  draft.choose("shared/sections", "mine");
  expect(await draft.save()).toBe(true);
  expect(submitted).toMatchObject([
    {
      revision: "2",
      language: "fr",
      values: {
        sections: [
          { id: "old", heading: "Avant" },
          { id: "hall", heading: "La nouvelle salle" },
        ],
      },
    },
  ]);
});

it("submits an undo even when the lost reply leaves the original caption looking unchanged", async () => {
  const { draft, submitted, loseReply } = edit();
  draft.write("sections", "fr", [
    { ...old, heading: "Jadis" },
    { ...hall, heading: "Notre salle" },
  ]);
  loseReply();
  expect(await draft.save()).toBe(false);
  draft.write("sections", "fr", french);
  expect(draft.isUnsaved).toBe(true);
  expect(await draft.save()).toBe(true);
  expect(submitted.at(-1)).toMatchObject({
    revision: "2",
    language: "fr",
    values: {
      sections: [
        { id: "old", heading: "Avant" },
        { id: "hall", heading: "Notre salle" },
      ],
    },
  });
});
