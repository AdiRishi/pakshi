import { expect, it } from "vitest";

import { cleanFolder } from "../../../src/images/folders.ts";

it.each([
  [" Walks / 2027 /", "Walks/2027"],
  ["Walks\\2027", "Walks/2027"],
  ["../Walks/./2027", "Walks/2027"],
  ["  ", ""],
])("reads the folder %j as %j", (typed, folder) => {
  expect(cleanFolder(typed)).toBe(folder);
});
