import { expect, it } from "vitest";

import { placeOf, type Version } from "../../../src/content/online.ts";

const version = (number: number, languages: readonly string[]): Version => ({
  number,
  languages,
  at: number * 1000,
  isPublished: languages.length > 0,
  revision: `revision ${number}`,
  title: "Fair",
  by: "Olga",
  wasPlanned: false,
  scheduled: null,
});
// The newest first, as the Runtime has them.
const versions = [
  version(5, ["en"]),
  version(4, []),
  version(3, ["fr"]),
  version(2, ["en", "fr"]),
  version(1, ["en"]),
];
const placesIn = (language: string, isOnline: boolean) =>
  versions.map((one) => placeOf(one, versions, language, isOnline));

it("says for each language on its own which version is online, and when each was replaced", () => {
  expect(placesIn("en", true)).toEqual([
    { kind: "online" },
    { kind: "draft" },
    { kind: "elsewhere" },
    { kind: "replaced", at: 5000 },
    { kind: "replaced", at: 2000 },
  ]);
  expect(placesIn("fr", true)).toEqual([
    { kind: "elsewhere" },
    { kind: "draft" },
    { kind: "online" },
    { kind: "replaced", at: 3000 },
    { kind: "elsewhere" },
  ]);
});

it("calls no version online in a language that somebody took offline", () => {
  expect(placesIn("fr", false)[2]).toEqual({ kind: "offline" });
});
