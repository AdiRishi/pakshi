import { expect, it } from "vitest";

import { refuseProjectName } from "../../src/project-name.ts";

it("keeps platform and Studio addresses separate from project names", () => {
  for (const name of ["tea--studio", "tea--shop", "studio", "login", "new", "xn"])
    expect(refuseProjectName(name)).toBeTruthy();
  expect(refuseProjectName("tea-studio")).toBeNull();
});

it("allows up to 32 characters so project workflow IDs fit", () => {
  expect(refuseProjectName("a".repeat(32))).toBeNull();
  expect(refuseProjectName("a".repeat(33))).toBeTruthy();
});
