import { expect, it } from "vitest";

import { site } from "../src/site";
import { startFoodBank } from "./food-bank";

const { local, run, refer } = await startFoodBank();

const findFamily = (id: string) => run(() => site.system.data.referrals.get({ id }));

it("forgets a family after eleven months, and keeps what the council got", async () => {
  const [old, newer] = [await refer(), await refer()];
  await run(async () => {
    await site.system.data.referrals.update(old.id, { day: "2026-02-01" });
    await site.system.data.referrals.update(newer.id, { day: "2026-02-20" });
    await site.system.data.council.create({
      quarter: "2026 Q1",
      area: "PL18",
      households: 1,
      adults: 2,
      children: 2,
    });
  });
  await local.advance("1 day");
  expect(await findFamily(old.id)).toBeNull();
  expect(await findFamily(newer.id)).not.toBeNull();
  expect(
    await run(() => site.system.data.council.get({ quarter: "2026 Q1", area: "PL18" })),
  ).toMatchObject({ households: 1, adults: 2, children: 2 });
});
