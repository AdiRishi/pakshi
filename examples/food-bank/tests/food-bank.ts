import { startTestSite } from "pakshi/testing";
import { afterAll, expect } from "vitest";

import { send } from "../src/functions/partners";
import { weekdays } from "../src/rules";
import { site } from "../src/site";

type Typed = Partial<Parameters<typeof send>[0]>;

/** A Monday. Every test starts at its midnight. */
const today = "2027-01-04";

/** A food bank that is open every day, with two partners and empty shelves. */
export async function startFoodBank() {
  const local = await startTestSite(site, { now: today });
  afterAll(() => local.stop());
  await local.publish("info", { openDays: [...weekdays], deliveryDays: [...weekdays] });

  const visitor = await local.visitor();
  const run = <T>(code: () => PromiseLike<T>) => visitor.run(code);
  const addPartner = async (name: string) =>
    (await run(() => site.system.data.partners.create({ name }))).id;
  const school = await addPartner("Hill School");
  const practice = await addPartner("Quay Practice");

  const colleagueOf = (partnerId: string, email: string) => local.visitor({ email, partnerId });
  const asha = await colleagueOf(school, "asha@example.com");

  let lastPhone = 7700900100;
  const sendFamily = (values: Typed = {}, by = asha) =>
    by.run(() =>
      send({
        name: "Sam Pascoe",
        phone: `0${++lastPhone}`,
        address: "2 Fore Street",
        postcode: "pl189ab",
        adults: 2,
        ages: "3 and 7",
        day: today,
        ...values,
      }),
    );
  const newest = () =>
    run(async () => {
      const { items } = await site.system.data.referrals.list({
        orderBy: { createdAt: "desc" },
        limit: 1,
      });
      if (!items[0]) throw new Error("Nobody has sent a family.");
      return items[0];
    });

  return {
    local,
    run,
    /** Works in the warehouse. */
    ravi: await local.visitor({ email: "ravi@example.com", name: "Ravi", warehouse: true }),
    /** Works at Hill School, and `ben` at Quay Practice. */
    asha,
    ben: await colleagueOf(practice, "ben@example.com"),
    school,
    sendFamily,
    newest,
    /** Sends a family, for today unless `values` name a day, and returns its referral. */
    refer: async (values: Typed = {}) => {
      expect(await sendFamily(values)).toMatchObject({ ok: true });
      return newest();
    },
    addFood: (
      name: string,
      lots: { left: number; useBy?: string }[],
      values: Partial<Parameters<typeof site.system.data.foods.create>[0]> = {},
    ) =>
      run(async () => {
        const { id } = await site.system.data.foods.create({
          name,
          shelf: "A1",
          wanted: 10,
          ...values,
        });
        for (const lot of lots)
          await site.system.data.lots.create({ foodId: id, arrived: lot.left, ...lot });
        return id;
      }),
  };
}
