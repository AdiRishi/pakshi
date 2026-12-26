import { expect, it } from "vitest";

import { openPartner } from "../src/functions/partners";
import { openToday, takeBackFood } from "../src/functions/work";
import { site } from "../src/site";
import { startFoodBank } from "./food-bank";

const { local, run, school, asha, sendFamily } = await startFoodBank();
const toDesk = { options: { to: "/desk" } };

it("lets a volunteer into the warehouse once staff take them on", async () => {
  await local.submit("volunteers", { name: "Jo", email: "jo@example.com", canDrive: true });
  const { items } = await run(() => site.system.data.volunteers.list({ limit: 1 }));
  const jo = await local.visitor({ email: "jo@example.com" });
  await expect(jo.run(() => openToday())).rejects.toMatchObject(toDesk);
  expect(await jo.run(() => takeBackFood({ id: "any" }))).toMatchObject({
    code: "not_a_volunteer",
  });

  for (const { id } of items) await local.press("volunteers", "take-on", id);
  expect(await jo.run(() => openToday())).toMatchObject({ parcels: [] });
});

it("lets a partner's colleague send families until staff stop the partner", async () => {
  expect(await asha.run(() => openPartner())).toMatchObject({ partner: "Hill School" });

  await run(() => site.system.data.partners.update(school, { active: false }));
  await expect(asha.run(() => openPartner())).rejects.toMatchObject(toDesk);
  expect(await sendFamily()).toMatchObject({ code: "not_a_partner" });
});
