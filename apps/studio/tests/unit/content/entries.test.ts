import type { Fields } from "@pakshi/staff";
import { expect, it } from "vitest";

import { compareDrafts, mergeDrafts, settleConflict } from "../../../src/content/entries.ts";
import { decode, encode } from "../../../src/content/inputs.ts";

const fields = {
  slug: { type: "text", unique: true },
  title: { type: "text", localized: true },
  meetingPoint: { type: "text", localized: true },
} satisfies Fields;

it("combines two people's edits without losing the other person's work", () => {
  const base = decode(fields, { slug: "harbour", title: "Harbour", meetingPoint: "Steps" });
  const mine = decode(fields, {
    slug: "harbour-loop",
    title: "Harbour Loop",
    meetingPoint: "Steps",
  });
  const theirs = decode(fields, { slug: "harbour", title: "Harbour Walk", meetingPoint: "Tower" });
  expect(compareDrafts(base, mine, theirs)).toEqual([
    { name: "slug", changedBy: "me" },
    { name: "title", changedBy: "both" },
    { name: "meetingPoint", changedBy: "them" },
  ]);
  expect(encode(mergeDrafts(mine, theirs, new Set(["slug"])))).toEqual({
    slug: "harbour-loop",
    title: "Harbour Walk",
    meetingPoint: "Tower",
  });
});

it("asks before it replaces a value that every language uses or publishes unseen changes", () => {
  const translation = [{ name: "title", changedBy: "me" }] as const;
  expect(settleConflict(fields, translation, false)).toBe("retry");
  expect(settleConflict(fields, [{ name: "slug", changedBy: "me" }], false)).toBe("ask");
  expect(settleConflict(fields, translation, true)).toBe("ask");
  expect(settleConflict(fields, [], true)).toBe("review");
});
