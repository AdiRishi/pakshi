import { expect, it } from "vitest";

import { quarterOf } from "../src/calendar";
import { packParcel, setOutcome } from "../src/server/parcels";
import { site } from "../src/site";
import { startFoodBank } from "./food-bank";

const bank = await startFoodBank();
const { local, run, dayIn } = bank;

it("keeps the council's numbers and forgets the family", async () => {
  const { id } = await bank.sendToday({ postcode: "PL19 8AA", adults: "1", ages: "4" });
  await run(() => packParcel(id, {}, "Ravi"));
  await run(() => setOutcome(id, "Handed over"));
  const { name: quarter } = quarterOf(await dayIn(0));
  await local.advance("1 days");
  const readNumbers = () => run(() => site.data.council.get({ quarter, area: "PL19" }));
  expect(await readNumbers()).toMatchObject({ households: 1, adults: 1, children: 1 });

  const elevenMonthsAgo = await dayIn(-340);
  await run(() => site.data.referrals.update(id, { day: elevenMonthsAgo }));
  await local.advance("1 days");
  expect(await run(() => site.data.referrals.get(id))).toBeNull();
}, 60_000);
