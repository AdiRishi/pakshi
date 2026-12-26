import { expect, it } from "vitest";

import { listing, openAsColleague, openAsOwner, openSite, siteOf } from "../support/studio.ts";

it("hides a price, an amount in any currency and money inside a list the same way", async () => {
  const currencies = ["GBP", "INR"];
  await openSite(
    siteOf({
      payments: { currencies: { GBP: "stripe", INR: "razorpay" } },
      roles: { helper: { label: "Helper", can: ["courses.edit", "activity.read"] } },
      collections: {
        courses: {
          made: "records",
          fields: {
            name: { kind: "text" },
            price: { kind: "price", currencies },
            paid: { kind: "amount", currencies, optional: true },
            sizes: {
              kind: "list",
              optional: true,
              fields: { size: { kind: "text" }, extra: { kind: "price", currencies } },
            },
          },
        },
      },
    }),
  );
  const olga = await openAsOwner();
  const course = { collection: "courses", id: "raga" };
  const first = { GBP: { $money: [4900, "GBP"] }, INR: { $money: [499_900, "INR"] } };
  const price = { ...first, GBP: { $money: [5900, "GBP"] } };
  const values = {
    name: "Raga",
    price,
    paid: { $money: [4900, "GBP"] },
    sizes: [{ id: "s", size: "Small", extra: price }],
  };
  await olga.call("records.create", {
    ...course,
    values: {
      ...values,
      price: first,
      paid: null,
      sizes: [{ id: "s", size: "Small", extra: first }],
    },
  });
  await olga.call("records.change", {
    ...course,
    version: (await olga.call("records.open", course)).record.version,
    values,
  });
  const hal = await openAsColleague(olga, "Hal", "helper");
  const all = { collection: "courses", show: "all", ...listing } as const;
  const hidden = { GBP: { $money: null }, INR: { $money: null } };

  const { record } = await hal.call("records.open", course);
  expect(record.values).toMatchObject({
    price: hidden,
    paid: { $money: null },
    sizes: [{ size: "Small", extra: hidden }],
  });
  // The order of a list, and the cursor that follows it, would say what each one costs.
  await expect(
    hal.call("records.list", { ...all, orderBy: [["price", "asc"]] }),
  ).rejects.toMatchObject({ code: "not_allowed" });
  const { collection, show, search, orderBy } = all;
  const sheet = await hal.call("records.export", { collection, show, search, orderBy, where: {} });
  expect(sheet.csv).toMatch(/^\uFEFFCreated,Name,Sizes\r\n[^,\r]+,Raga,Small\r\n$/u);
  const lines = await hal.call("activity.list", { search: null, cursor: null });
  const hiddenAmount = { $money: null };
  expect(lines.items.find(({ operation }) => operation === "records.change")?.changes).toEqual([
    { label: "Price (GBP)", entry: null, before: hiddenAmount, after: hiddenAmount },
    { label: "Paid", entry: null, before: null, after: hiddenAmount },
    { label: "Extra (GBP) (Small)", entry: null, before: hiddenAmount, after: hiddenAmount },
  ]);

  // They send the amounts back as they got them, and those stay what they were.
  const { version } = record;
  await hal.call("records.change", {
    ...course,
    version,
    values: { name: "Raga at dawn", price: hidden, sizes: [{ id: "s", size: "S", extra: hidden }] },
  });
  const after = (await olga.call("records.open", course)).record;
  expect(after.values).toMatchObject({
    name: "Raga at dawn",
    price,
    sizes: [{ size: "S", extra: price }],
  });
  const cheaper = { GBP: { $money: [1, "GBP"] }, INR: { $money: null } };
  await expect(
    hal.call("records.change", { ...course, version: after.version, values: { price: cheaper } }),
  ).rejects.toMatchObject({ code: "not_allowed" });
});
