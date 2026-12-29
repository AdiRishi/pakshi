import { expect, it } from "vitest";

import { gapsIn, reachOf } from "../../../src/settings/delivery/coverage.ts";

const rodrigues = {
  id: "rodrigues",
  name: "Rodrigues",
  countries: ["MU"],
  regions: [],
  postcodes: ["R"],
  revision: 1,
};
const drivers = { collects: false, goesTo: ["MU"], notTo: ["rodrigues"] };
const boat = { collects: false, goesTo: ["rodrigues"], notTo: [] };
const pickup = { collects: true, goesTo: [], notTo: [] };

it("finds a zone that every delivery leaves out until one names it", () => {
  const gaps = (deliveries: Parameters<typeof gapsIn>[0]) =>
    gapsIn(deliveries, [rodrigues], ["MU", "RE"]);
  expect(gaps([pickup])).toMatchObject({ countries: ["MU", "RE"], partly: [], zones: [] });
  expect(gaps([drivers, pickup])).toMatchObject({ countries: ["RE"], zones: [rodrigues] });
  expect(gaps([drivers, boat])).toMatchObject({ countries: ["RE"], partly: [], zones: [] });
  expect(gaps([boat])).toMatchObject({ countries: ["RE"], partly: ["MU"], zones: [] });
});

it("says that a delivery to a whole country reaches its zones too, unless it leaves them out", () => {
  const reach = (delivery: Parameters<typeof reachOf>[0]) =>
    reachOf(delivery, rodrigues, [rodrigues]);
  expect(reach({ ...drivers, notTo: [] })).toBe("around");
  expect(reach(drivers)).toBe("left_out");
  expect(reach(boat)).toBe("named");
  expect(reach({ ...boat, goesTo: ["RE"] })).toBeNull();
  expect(reach(pickup)).toBeNull();
});
