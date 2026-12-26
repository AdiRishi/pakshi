import { startTestSite } from "pakshi/testing";
import { afterAll, expect } from "vitest";
import type { z } from "zod";

import { familySchema } from "../src/family";
import { weekdays } from "../src/rules";
import { sendFamily } from "../src/server/referrals";
import { site } from "../src/site";

type Typed = Partial<z.input<typeof familySchema>>;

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

  let lastPhone = 7700900100;
  const send = (values: Typed = {}, partnerId = school) => {
    const family = familySchema.parse({
      name: "Sam Pascoe",
      phone: `0${++lastPhone}`,
      address: "2 Fore Street",
      postcode: "pl189ab",
      adults: "2",
      ages: "3 and 7",
      cannotEat: [],
      noCooker: false,
      noFridge: false,
      note: "",
      delivery: false,
      day: today,
      ...values,
    });
    return run(() => sendFamily(partnerId, "Asha", family));
  };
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
    school,
    practice,
    send,
    newest,
    /** Sends a family, for today unless `values` name a day, and returns its referral. */
    refer: async (values: Typed = {}) => {
      expect(await send(values)).toBeUndefined();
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
