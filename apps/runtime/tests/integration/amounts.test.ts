import { expect, it } from "vitest";

import { listing, openAsColleague, openAsOwner, openSite, siteOf } from "../support/studio.ts";

it("shows no amount of a record to whoever may not see money, by any way", async () => {
  await openSite(
    siteOf({
      payments: { currencies: { GBP: "stripe" } },
      roles: { helper: { label: "Helper", can: ["places.edit"] } },
      collections: {
        places: {
          made: "records",
          fields: { name: { kind: "text" }, paid: { kind: "money", currency: "GBP" } },
        },
      },
    }),
  );
  const olga = await openAsOwner();
  const place = { collection: "places", id: "asha" };
  await olga.call("records.create", {
    ...place,
    values: { name: "Asha", paid: { $money: [4200, "GBP"] } },
  });
  const hal = await openAsColleague(olga, "Hal", "helper");
  const all = { collection: "places", show: "all", ...listing } as const;
  const { record } = await hal.call("records.open", place);
  expect(record.values).toMatchObject({ name: "Asha", paid: { $money: null } });
  const [listed] = (await hal.call("records.list", all)).items;
  expect(listed?.values).toMatchObject({ paid: { $money: null } });
  const notAllowed = { code: "not_allowed" };
  const where = { paid: { gt: { $money: [4000, "GBP"] } } };
  await expect(hal.call("records.list", { ...all, where })).rejects.toMatchObject(notAllowed);
  await expect(
    hal.call("records.list", { ...all, orderBy: [["paid", "asc"]] }),
  ).rejects.toMatchObject(notAllowed);
  const { collection, show, search, orderBy } = all;
  const sheet = await hal.call("records.export", { collection, show, search, orderBy, where: {} });
  // Created and Name are all of it: no column and no cell has the amount.
  expect(sheet.csv).toMatch(/^\uFEFFCreated,Name\r\n[^,\r]+,Asha\r\n$/u);
  const cheaper = { ...place, version: record.version, values: { paid: { $money: [1, "GBP"] } } };
  await expect(hal.call("records.change", cheaper)).rejects.toMatchObject(notAllowed);
  await expect(
    hal.call("records.create", {
      ...place,
      id: "new",
      values: { name: "Kiri", ...cheaper.values },
    }),
  ).rejects.toMatchObject(notAllowed);
  // What they can change stays theirs to change, and the amount stays as it was.
  await hal.call("records.change", {
    ...place,
    version: record.version,
    values: { name: "Asha Rao" },
  });
  expect((await olga.call("records.open", place)).record.values).toMatchObject({
    name: "Asha Rao",
    paid: { $money: [4200, "GBP"] },
  });
});
