import type { Fields } from "@repo/definition";
import { expect, it } from "vitest";

import { stillThere, whereOf } from "../../src/lists/address.ts";
import type { Collection } from "../../src/shell/site.ts";

const clock = { timeZone: "Europe/London", locale: "en-GB" };
const fields: Fields = {
  topics: { kind: "select", many: true, options: ["News", "Events"] },
  section: { kind: "select", optional: true, options: ["Sport", "Culture"] },
};
const stories: Pick<Collection, "fields" | "filters" | "owned"> = {
  fields,
  filters: ["topics", "section"],
  owned: false,
};

it("shows only the choices of a shared address that the server is asked for", () => {
  const { filters = {} } = stillThere(
    { filters: { topics: { choices: ["News", "Events"] }, section: { choices: ["", "Sport"] } } },
    stories,
    [],
  );
  expect(filters).toEqual({ topics: { choices: ["News"] }, section: { choices: ["Sport"] } });
  expect(whereOf(stories, filters, clock)).toEqual({ topics: { has: "News" }, section: "Sport" });
});
