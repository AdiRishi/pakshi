import { formInputs } from "@repo/definition/wire";
import { isNotFound } from "@tanstack/react-router";
import { action, defineSite, field, query } from "pakshi";
import { serve } from "pakshi/worker";
import { expect, it } from "vitest";

import { test } from "../support/local.ts";
import { openSite } from "../support/site-worker.ts";

const school = defineSite({
  name: "School",
  timeZone: "Europe/London",
  languages: ["en"],
  data: {},
});
const options = ["Hall", "Garden"];

test("refuses a retired venue in a default or a form prefill and accepts a current choice", async ({
  local,
}) => {
  const { visit } = await local.site(school);
  const booking = (venue: string) =>
    action({
      input: { venue: field.select({ options, default: venue }) },
      run: ({ input }) => input.venue,
    });
  const book = booking("Pier");
  const invalid = { ok: false, code: "invalid", fields: { venue: expect.any(String) } };
  expect((await visit(() => book())).result).toMatchObject(invalid);
  const form = new FormData();
  form.set(formInputs.trap, "");
  form.set(formInputs.waited, "60000");
  form.set("pakshi.values", JSON.stringify({ venue: "Pier" }));
  // SAFETY: It is an action of this site.
  expect((await visit(() => serve(booking("Garden") as never, form))).result).toMatchObject({
    answer: invalid,
  });
  expect((await visit(() => book({ venue: "Hall" }))).result).toMatchObject({
    ok: true,
    value: "Hall",
  });
});

test("checks a query's default choices against the same limit as supplied choices", async ({
  local,
}) => {
  const { visit } = await local.site(school);
  const find = query({
    input: { venues: field.select({ options, many: true, max: 1, default: ["Hall", "Garden"] }) },
    run: ({ input }) => input.venues,
  });
  await expect(visit(() => find())).rejects.toSatisfy(isNotFound);
  await expect(visit(() => find({ venues: ["Pier"] }))).rejects.toSatisfy(isNotFound);
  expect((await visit(() => find({ venues: ["Hall", "Hall"] }))).result).toEqual(["Hall"]);
});

it("gives an action an empty guest list when the visitor clears it", async () => {
  const { visit } = openSite(school);
  const book = action({
    input: { guests: field.list({ optional: true, fields: { name: field.text() } }) },
    run: ({ input }) => input.guests,
  });
  expect((await visit(() => book({ guests: null }))).result).toMatchObject({ ok: true, value: [] });
});

test("counts each default venue once, including inside a group", async ({ local }) => {
  const { visit } = await local.site(school);
  const venues = field.select({ options, many: true, max: 1, default: ["Garden", "Garden"] });
  const find = query({
    input: { trip: field.group({ fields: { venues } }) },
    run: ({ input }) => input.trip.venues,
  });
  expect((await visit(() => find({ trip: {} }))).result).toEqual(["Garden"]);
});

test("refuses a single default when a dynamic field needs several choices", async ({ local }) => {
  const { visit } = await local.site(school);
  const venues = (many: boolean) => field.select({ options, many, default: "Garden" });
  const book = action({ input: { venues: venues(true) }, run: ({ input }) => input.venues });
  expect((await visit(() => book())).result).toMatchObject({ ok: false, code: "invalid" });
});

test("takes a donation in rupees and refuses one that the visitor wrote in pounds", async ({
  local,
}) => {
  const { visit } = await local.site(school);
  const give = action({
    input: { amount: field.money({ currency: "INR" }) },
    run: ({ input }) => input.amount.minorUnits,
  });
  const send = async (amount: string) => {
    const form = new FormData();
    form.set(formInputs.trap, "");
    form.set(formInputs.waited, "60000");
    form.set("amount", amount);
    // SAFETY: It is an action of this site.
    return (await visit(() => serve(give as never, form))).result;
  };
  expect(await send("₹1,23,456.78")).toMatchObject({ answer: { ok: true, value: 12_345_678 } });
  expect(await send("£4,999.50")).toMatchObject({
    answer: { ok: false, code: "invalid", fields: { amount: expect.any(String) } },
  });
});
