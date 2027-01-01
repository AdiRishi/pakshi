import type { Fields } from "@repo/definition";
import { expect, it } from "vitest";

import { stillThere, whereOf } from "../../../src/lists/address.ts";
import type { Collection } from "../../../src/shell/site.ts";

const clock = { today: "2027-05-01", timeZone: "Europe/London", locale: "en-GB" };
const fields: Fields = {
  topics: { kind: "select", many: true, options: ["News", "Events"] },
  section: { kind: "select", optional: true, options: ["Sport", "Culture"] },
};
const events: Pick<Collection, "fields" | "filters" | "owned"> = {
  fields: { day: { kind: "date" } },
  filters: ["day"],
  owned: false,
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

it("resolves a shared upcoming-events filter against the current site day", () => {
  const { filters = {} } = stillThere({ filters: { day: { period: "fromToday" } } }, events, []);
  expect(whereOf(events, filters, clock)).toEqual({ day: { gte: "2027-05-01" } });
  expect(whereOf(events, filters, { ...clock, today: "2027-05-02" })).toEqual({
    day: { gte: "2027-05-02" },
  });
});

it("limits Online since to the selected days, including the last evening in London", () => {
  const articles = { ...stories, filters: ["publishedAt", "section"] };
  const { filters = {} } = stillThere(
    {
      filters: {
        publishedAt: { days: ["2027-07-01", "2027-07-25"] },
        section: { choices: ["Sport"] },
      },
    },
    articles,
    [],
  );
  expect(whereOf(articles, filters, clock)).toEqual({
    publishedAt: {
      gte: { $date: "2027-06-30T23:00:00.000Z" },
      lt: { $date: "2027-07-25T23:00:00.000Z" },
    },
    section: "Sport",
  });
});
