import { expect, it } from "vitest";

import { fromLocalInput, toLocalInput } from "../../src/format.ts";

it("shows and reads a time on the site's clock", () => {
  const london = { locale: "en-GB", timeZone: "Europe/London" };
  const summer = "2027-07-01T08:00:00.000Z";
  expect(toLocalInput(summer, london)).toBe("2027-07-01T09:00");
  expect(fromLocalInput("2027-07-01T09:00", london)).toBe(summer);
  expect(fromLocalInput("2027-01-04T09:00", london)).toBe("2027-01-04T09:00:00.000Z");
});
