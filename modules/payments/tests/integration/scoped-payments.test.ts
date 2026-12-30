import { expect, it } from "vitest";

import { browserOf, createRecord } from "../people.ts";
import { definition, openSite } from "../site.ts";

it("keeps a paid record private from staff who can read the payment alone", async () => {
  const site = await openSite({
    definition: {
      ...definition,
      collections: {
        ...definition.collections,
        stays: {
          made: "records",
          staffScope: "branchId",
          fields: {
            branchId: { kind: "reference", to: "branches" },
            name: { kind: "text" },
          },
        },
        branches: { made: "records", fields: { name: { kind: "text" } } },
      },
    },
  });
  const branchId = await createRecord(site, "branches", { name: "Melbourne" });
  const guest = browserOf(site, null, "guest-1");
  const id = await guest.buy({
    creates: { stays: [{ name: "Asha", branchId }] },
    amount: 5000,
    title: "Deposit",
    email: "asha@home.example",
  });
  const payment = await site.staff("money.payment", { id });
  expect(payment).toMatchObject({ creates: [], for: null, title: "Deposit" });
  const refund = await site.staff("money.prepare_refund", { payment: id, left: null });
  expect(refund.cancels?.records).toEqual([]);
});
