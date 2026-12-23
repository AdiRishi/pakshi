import type { ContentDraft, Fields, Values } from "@pakshi/staff";
import { describe, expect, it } from "vitest";

import {
  compareDrafts,
  describeTextChange,
  mergeDrafts,
  stateOf,
  titleOf,
} from "../../../src/content/entries.ts";
import { decode, encode } from "../../../src/content/inputs.ts";

const fields = {
  slug: { type: "text", unique: true },
  title: { type: "text", localized: true },
  meetingPoint: { type: "text", localized: true },
} satisfies Fields;

function draft(data: Values, live?: Values): ContentDraft {
  const place = { collection: "walks", id: "harbour", locale: "fr" };
  return {
    ...place,
    version: "v1",
    data,
    live: live ? { ...place, revision: "r1", data: live } : null,
    updatedAt: 0,
    scheduledAt: null,
  };
}

it("titles an entry by its title even when the site declares the slug first", () => {
  expect(titleOf(fields, { slug: "harbour-loop", title: "Harbour Loop" })).toBe("Harbour Loop");
});

describe("the state of a translation", () => {
  it("is untranslated while only shared fields have values", () => {
    expect(stateOf(fields, draft({ slug: "harbour-loop" }), true)).toBe("untranslated");
  });

  it("is a plain draft on a site with one language", () => {
    expect(stateOf(fields, draft({ slug: "harbour-loop" }), false)).toBe("draft");
  });

  it("reports unpublished changes only when the draft differs from the live version", () => {
    const live = { title: "La boucle" };
    expect(stateOf(fields, draft({ title: "La boucle" }, live), true)).toBe("live");
    expect(stateOf(fields, draft({ title: "Le port" }, live), true)).toBe("edited");
  });
});

describe("two people editing one entry", () => {
  const base = decode(fields, { slug: "harbour", title: "Harbour", meetingPoint: "Steps" });
  const mine = decode(fields, {
    slug: "harbour-loop",
    title: "Harbour Loop",
    meetingPoint: "Steps",
  });
  const theirs = decode(fields, { slug: "harbour", title: "Harbour Walk", meetingPoint: "Tower" });

  it("says who changed each field that differs", () => {
    expect(compareDrafts(base, mine, theirs)).toEqual([
      { name: "slug", changedBy: "me" },
      { name: "title", changedBy: "both" },
      { name: "meetingPoint", changedBy: "them" },
    ]);
  });

  it("combines the chosen fields without losing the other person's work", () => {
    expect(encode(mergeDrafts(mine, theirs, new Set(["slug"])))).toEqual({
      slug: "harbour-loop",
      title: "Harbour Walk",
      meetingPoint: "Tower",
    });
  });
});

it("shows a reviewer only the words that changed", () => {
  expect(
    describeTextChange("Meet by the ferry steps at nine.", "Meet by the clock tower at nine."),
  ).toEqual({
    before: "Meet by the ",
    removed: "ferry steps ",
    added: "clock tower ",
    after: "at nine.",
  });
});
