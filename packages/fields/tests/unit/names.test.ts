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
