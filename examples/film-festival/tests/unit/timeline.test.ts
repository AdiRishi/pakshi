import { expect, it } from "vitest";

import { layOutDay } from "../../src/timeline";

it("keeps a cancelled showing visible when its replacement takes the same hall and time", () => {
  const cancelled = {
    hall: "Old Mill",
    starts: "16:30",
    film: { minutes: 45 },
    status: "Cancelled",
  };
  const replacement = { hall: "Old Mill", starts: "16:30", film: { minutes: 30 } };
  const evening = { hall: "Old Mill", starts: "19:00", film: { minutes: 45 } };

  const { slots } = layOutDay([cancelled, replacement, evening]);
  expect(slots).toMatchObject([
    { showing: cancelled, row: 3, end: 4 },
    { showing: replacement, row: 4, end: 13 },
    { showing: evening, row: 13, end: 16 },
  ]);
});
