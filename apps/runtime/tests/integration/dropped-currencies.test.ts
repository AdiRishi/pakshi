import { expect, it } from "vitest";

import { openAsColleague, openAsOwner, openSite, siteOf } from "../support/studio.ts";

it("lets staff who see no amounts change the rest, whatever became of the currencies since", async () => {
  const siteIn = (currencies: string[]) =>
    siteOf({
      payments: { currencies: { GBP: "stripe", INR: "razorpay" } },
      roles: { helper: { label: "Helper", can: ["courses.edit"] } },
      collections: {
        courses: {
          made: "records",
          fields: { name: { kind: "text" }, price: { kind: "price", currencies } },
        },
      },
    });
  await openSite(siteIn(["GBP", "INR", "USD"]));
  const olga = await openAsOwner();
  const course = { collection: "courses", id: "raga" };
  const price = { GBP: { $money: [4900, "GBP"] }, INR: { $money: [499_900, "INR"] } };
  await olga.call("records.create", {
    ...course,
    values: { name: "Raga", price: { ...price, USD: { $money: [6900, "USD"] } } },
  });
  await openSite(siteIn(["INR", "GBP"]));

  const hal = await openAsColleague(olga, "Hal", "helper");
  const { record } = await hal.call("records.open", course);
  const { price: hidden = null } = record.values;
  await hal.call("records.change", {
    ...course,
    version: record.version,
    values: { name: "Raga at dawn", price: hidden },
  });
  expect((await olga.call("records.open", course)).record.values).toMatchObject({
    name: "Raga at dawn",
    price,
  });
});
