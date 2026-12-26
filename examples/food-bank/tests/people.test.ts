import { expect, it } from "vitest";

import { findDesk } from "../src/server/people";
import { site } from "../src/site";
import { startFoodBank } from "./food-bank";

const { local, run, school } = await startFoodBank();

it("lets a volunteer into the warehouse once staff take them on", async () => {
  await local.submit("volunteers", { name: "Ravi", email: "ravi@example.com", canDrive: true });
  const { items } = await run(() => site.system.data.volunteers.list({ limit: 1 }));
  const ravi = await local.visitor({ email: "ravi@example.com" });
  expect((await ravi.run(findDesk)).warehouse).toBe(false);

  for (const { id } of items) await local.press("volunteers", "take-on", id);
  expect((await ravi.run(findDesk)).warehouse).toBe(true);
});

it("lets a partner's colleague send families until staff stop the partner", async () => {
  const asha = await local.visitor({ email: "asha@example.com", partnerId: school });
  expect(await asha.run(findDesk)).toMatchObject({
    warehouse: false,
    partner: { name: "Hill School" },
  });

  await run(() => site.system.data.partners.update(school, { active: false }));
  expect((await asha.run(findDesk)).partner).toBeNull();
});
