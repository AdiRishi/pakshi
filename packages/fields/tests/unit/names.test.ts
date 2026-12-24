import { expect, it } from "vitest";

import { checkFields, type Fields } from "../../src/index.ts";

it("requires distinct, valid storage keys on top-level fields", () => {
  const meetingPoint = { type: "text" } as const;
  const startLocation = { ...meetingPoint, key: "meetingPoint" };
  for (const fields of [
    { meetingPoint, startLocation },
    { startLocation, destination: { ...meetingPoint, key: "MeetingPoint" } },
    { startLocation: { ...meetingPoint, key: "start.location" } },
    { startLocation: { ...meetingPoint, key: "constructor" } },
    { route: { type: "group", fields: { startLocation } } },
    { route: { type: "blocks", blocks: { stop: { startLocation } } } },
  ] satisfies Fields[])
    expect(() => checkFields(fields, "walks", { collections: ["walks"] })).toThrow(/walks/u);
});

it("requires storage keys that differ after they are written as column names", () => {
  const text = { type: "text" } as const;
  const lead = { type: "reference", collection: "walks" } as const;
  const same = { startAt: text, start_at: text };
  for (const fields of [
    same,
    { to: { ...text, key: "meetingPoint" }, meeting_point: text },
    { leadGuide: lead, lead_guide: text },
    { route: { type: "group", fields: same } },
    { route: { type: "blocks", blocks: { stop: { route: { type: "group", fields: same } } } } },
  ] satisfies Fields[])
    expect(() =>
      checkFields(fields, "walks", { collections: ["walks"], nestedKeys: true }),
    ).toThrow(/would both be stored as "/u);
});
