import { expect, it } from "vitest";

import { kitchen, soldOut } from "../../src/kitchen";
import { site } from "../../src/site";
import { local } from "../local";

it("lets a cook sell out a dish but refuses an invited visitor with the same details", async () => {
  const cook = await local.visitor({ email: "cook@example.com", cook: true });
  const guest = await local.visitor({ email: "guest@example.com" });
  const { dishes } = site.system.data;
  const { id, version } = await cook.run(() => dishes.create({ name: "Gnocchi" }));
  await cook.run(() => dishes.create({ name: "Ravioli" }));

  expect(await guest.run(() => kitchen())).toEqual([]);
  expect(await guest.run(() => soldOut({ id, version }))).toMatchObject({ code: "denied" });
  const menu = await cook.run(() => kitchen());
  expect(menu).toContainEqual({ id, version, name: "Gnocchi", available: true });
  await cook.run(() => soldOut({ id, version }));
  const updated = await cook.run(() => kitchen());
  expect(updated).toContainEqual(expect.objectContaining({ name: "Gnocchi", available: false }));
  expect(updated).toContainEqual(expect.objectContaining({ name: "Ravioli", available: true }));
  const page = await cook.fetch("/it/cucina");
  expect(page.status).toBe(200);
  expect(await page.text()).toContain("Esaurito");
});

it("refuses an old kitchen form after the dish is back on the menu", async () => {
  const cook = await local.visitor({ email: "chef@example.com", cook: true });
  const { dishes } = site.system.data;
  const { id, version } = await cook.run(() => dishes.create({ name: "Risotto" }));
  await cook.run(() => soldOut({ id, version }));
  await cook.run(() => dishes.update(id, { available: true }));
  expect(await cook.run(() => soldOut({ id, version }))).toMatchObject({ code: "condition" });
  expect(await cook.run(() => kitchen())).toContainEqual(
    expect.objectContaining({ name: "Risotto", available: true }),
  );
});
