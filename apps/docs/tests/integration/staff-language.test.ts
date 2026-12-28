import { expect, it } from "vitest";

import { kitchen, soldOut } from "../../src/kitchen";
import { site } from "../../src/site";
import { local } from "../local";

it("lets only the cook see the kitchen and mark a dish sold out", async () => {
  const cook = await local.visitor({ email: "cook@example.com", cook: true });
  const guest = await local.visitor({ email: "guest@example.com" });
  const { id } = await cook.run(() => site.system.data.dishes.create({ name: "Gnocchi" }));
  expect(await guest.run(() => kitchen())).toEqual([]);
  expect(await guest.run(() => soldOut({ id }))).toMatchObject({ code: "denied" });
  expect(await cook.run(() => kitchen())).toMatchObject([{ id, available: true }]);
  await cook.run(() => soldOut({ id }));
  expect(await cook.run(() => kitchen())).toMatchObject([{ id, available: false }]);
});
