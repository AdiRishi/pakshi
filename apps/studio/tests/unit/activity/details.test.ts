import { expect, it } from "vitest";

import { detailsFor, emptyDetail, readDetails } from "../../../src/activity/details.ts";

it("sends each detail with its own type, once every one has an answer", () => {
  const rows = [
    { ...emptyDetail(), name: "bookingId", value: "bay-1" },
    { ...emptyDetail(), name: "approved", kind: "boolean", value: "no" } as const,
    { ...emptyDetail(), name: "places", kind: "number", value: "4" } as const,
  ];
  expect(readDetails({ mode: "fields", rows })).toEqual({
    status: "ready",
    value: { bookingId: "bay-1", approved: false, places: 4 },
  });
  const unanswered = detailsFor([{ name: "approved", kind: "boolean" }]);
  expect(readDetails(unanswered)).toMatchObject({ status: "incomplete" });
});
