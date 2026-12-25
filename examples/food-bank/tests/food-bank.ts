import { startTestSite } from "pakshi/testing";
import { afterAll, expect } from "vitest";
import type { z } from "zod";

import { familySchema } from "../src/family";
import { weekdays } from "../src/rules";
import { sendFamily } from "../src/server/referrals";
import { site } from "../src/site";

/** A food bank that is open every day, with two partners and empty shelves. */
export async function startFoodBank() {
  const local = await startTestSite(site);
  afterAll(() => local.stop());
  await local.publish("info", { openDays: [...weekdays], deliveryDays: [...weekdays] });

  const visitor = await local.visitor();
  const run = <T>(code: () => Promise<T>) => visitor.run(code);
  const [school, practice] = await run(() =>
    Promise.all(
      ["Hill School", "Quay Practice"].map((name) => site.data.partners.create({ name })),
    ),
  );
  if (!school || !practice) throw new Error("The partners are missing.");

  let lastPhone = 7700900100;
  const fillIn = (values: Partial<z.input<typeof familySchema>>) =>
    familySchema.parse({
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
      day: site.today(),
      ...values,
    });

  const send = (values: Partial<z.input<typeof familySchema>> = {}, partnerId = school.id) =>
    run(() => sendFamily(partnerId, "Asha", fillIn(values)));
  const newest = () =>
    run(async () => {
      const { items } = await site.data.referrals.list({
        orderBy: { createdAt: "desc" },
        limit: 1,
      });
      if (!items[0]) throw new Error("Nobody has sent a family.");
      return items[0];
    });

  return {
    local,
    run,
    school: school.id,
    practice: practice.id,
    send,
    newest,
    /** Sends a family for today and returns its referral. */
    sendToday: async (values: Partial<z.input<typeof familySchema>> = {}) => {
      expect(await send(values)).toBeUndefined();
      return newest();
    },
    dayIn: (days: number) => run(async () => site.today({ days })),
    addFood: (
      name: string,
      lots: { left: number; useBy?: string }[],
      values: Partial<Parameters<typeof site.data.foods.create>[0]> = {},
    ) =>
      run(async () => {
        const { id } = await site.data.foods.create({ name, shelf: "A1", wanted: 10, ...values });
        for (const lot of lots)
          await site.data.lots.create({ foodId: id, arrived: lot.left, ...lot });
        return id;
      }),
  };
}
