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

const dinars = defineSite({
  name: "Souk",
  timeZone: "Asia/Kuwait",
  languages: ["en-GB", "de"],
  data: {},
});
const offer = action({
  input: {
    price: field.money({ currency: "KWD", optional: true }),
    size: field.group({
      optional: true,
      fields: { extra: field.money({ currency: "KWD" }), metres: field.number({ decimals: 3 }) },
    }),
  },
  run: ({ input }) => [
    input.price?.minorUnits ?? null,
    input.size?.extra.minorUnits ?? null,
    input.size?.metres ?? null,
  ],
});

test("reads an amount as its page writes it, for any browser and with or without JavaScript", async ({
  local,
}) => {
  const { visit } = await local.site(dinars);
  const reads = { "Accept-Language": "fr-FR,en-US;q=0.5" };
  for (const [page, text, units] of [
    ["/en-GB/sell", "1,250", 1_250_000],
    ["/en-GB/sell", "1.250", 1250],
    ["/de/sell", "1.250", 1_250_000],
    ["/de/sell", "1,250", 1250],
  ] as const) {
    // Without JavaScript the browser sends a form, and otherwise the values of its inputs.
    const form = new FormData();
    form.set(formInputs.trap, "");
    form.set(formInputs.waited, "60000");
    form.set("price", text);
    form.set("size.extra", text);
    // What `<input type="number">` sends, also in German.
    form.set("size.metres", "1.250");
    const answer = { ok: true, value: [units, units, 1.25] };
    // SAFETY: It is an action of this site.
    const sent = await visit(() => serve(offer as never, form), "", page, reads);
    expect(sent.result).toMatchObject({ answer });
    const values = { price: text, size: { extra: text, metres: "1.250" } };
    // SAFETY: A page can send texts for all of them.
    const called = await visit(() => offer(values as never), "", page, reads);
    expect(called.result).toMatchObject(answer);
  }
});

test("says that an empty amount is none, and refuses one that it can't read", async ({ local }) => {
  const { visit } = await local.site(dinars);
  // SAFETY: A page can send texts for all of them.
  const send = async (price: string) => (await visit(() => offer({ price } as never))).result;
  expect(await send(" ")).toMatchObject({ ok: true, value: [null, null, null] });
  for (const price of ["1,2,5,0", "1 2.50", "1.2505", "£1.250"])
    expect(await send(price)).toMatchObject({
      ok: false,
      code: "invalid",
      fields: { price: expect.any(String) },
    });
  // No page makes these, and anybody can send them.
  for (const minorUnits of [-1, 0.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) {
    const price = { minorUnits, currency: "KWD" };
    // SAFETY: An amount that the types of the action refuse.
    expect((await visit(() => offer({ price } as never))).result).toMatchObject({
      ok: false,
      code: "invalid",
      fields: { price: "This isn't an amount in KWD." },
    });
  }
});
