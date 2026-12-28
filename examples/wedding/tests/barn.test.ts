import { expect, it } from "vitest";

import { site } from "../src/site";
import { guest, invite, yes } from "./guests";

it("refuses two guests for the last barn place and lets them swap who comes", async () => {
  for (const household of [await invite("Many", 60), await invite("Others", 59)])
    expect(await household.answer()).toMatchObject({ ok: true });

  const pair = await invite("Pair", 2);
  expect(await pair.answer()).toMatchObject({ code: "barn_full" });
  expect((await pair.read()).guests).toMatchObject([{ wedding: null }, { wedding: null }]);
  expect(await pair.answer((place) => ({ ...yes, wedding: place ? "Yes" : "No" }))).toMatchObject({
    ok: true,
  });
  expect(await pair.answer((place) => ({ ...yes, wedding: place ? "No" : "Yes" }))).toMatchObject({
    ok: true,
  });
  expect((await pair.read()).guests).toMatchObject([{ wedding: "Yes" }, { wedding: "No" }]);
  expect(await guest.run(() => site.system.data.guests.count({ where: { wedding: "Yes" } }))).toBe(
    120,
  );
});
