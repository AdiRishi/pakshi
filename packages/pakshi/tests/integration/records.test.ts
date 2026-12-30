import { createStaffClient } from "@repo/staff-client";
import { defineSite, field, markdown, money, records, refused } from "pakshi";
import { RichText } from "pakshi/react";
import { startHandlers, endHandlers } from "pakshi/worker";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { assert, expect } from "vitest";

import { test } from "../support/local.ts";
import { site as lodge } from "../types/sites/bunkhouse/src/site.ts";
import { pack } from "../types/sites/foodbank/src/packing.ts";
import { site as food } from "../types/sites/foodbank/src/site.ts";

startHandlers("staff");
try {
  await import("../types/sites/foodbank/src/handlers/staff.ts");
  await import("../types/sites/bunkhouse/src/handlers/stays.ts");
} finally {
  endHandlers("staff");
}

const staff = { id: "1", name: "Mira", email: "mira@x.example", permissions: [] };

test("emails the school only when the collection succeeds against the current referral", async ({
  local,
}) => {
  const { visit, handle, runtime } = await local.site(food);
  const { referrals } = food.system.data;
  const { result: record } = await visit(async () => {
    const { id: accountId } = await food.system.accounts.add({
      email: "desk@school.example",
      school: "St Mary's",
      tier: "partner",
    });
    return referrals.create({ accountId, family: "Okafor", people: 2, status: "packed" });
  });
  const collect = (version: string) =>
    handle("action:referrals.collected", {
      staff,
      record: { id: record.id, version, accountId: record.accountId, family: "Okafor" },
    });
  const { result: edited } = await visit(() => referrals.update(record.id, { people: 3 }));
  expect(await collect(record.version)).toMatchObject({ ok: { refused: { code: "condition" } } });
  await runtime.settle();
  expect(await runtime.emails()).toEqual([]);
  expect(await collect(edited.version)).toMatchObject({ ok: { message: null } });
  await runtime.settle();
  expect((await visit(() => referrals.get({ id: record.id }))).result?.status).toBe("collected");
  expect(await runtime.emails()).toMatchObject([
    { to: "desk@school.example", subject: expect.stringContaining("Okafor") },
  ]);
});

test("charges two guests the published nightly rates when staff book by phone", async ({
  local,
}) => {
  const { visit, handle, runtime } = await local.site(lodge);
  const studio = createStaffClient({ send: runtime.askAsStaff });
  const publish = async (
    collection: string,
    id: string,
    values: Parameters<typeof studio.call<"content.save_draft">>[1]["values"],
  ) => {
    const entry = { collection, id };
    const { revision } = await studio.call("content.save_draft", {
      ...entry,
      language: "en-GB",
      values,
      seo: null,
      revision: null,
    });
    await studio.call("content.publish", { ...entry, languages: ["en-GB"], revision });
  };
  await publish("dorms", "loft", { name: "Loft", beds: 4 });
  await publish("seasons", "winter", {
    name: "Winter",
    starts: "2027-01-01",
    nightly: { $money: [2000, "GBP"] },
  });
  await publish("seasons", "spring", {
    name: "Spring",
    starts: "2027-03-01",
    nightly: { $money: [2500, "GBP"] },
  });
  expect(
    await handle("action:dorms.phone-booking", {
      staff,
      record: { id: "loft" },
      input: { name: "Asha", people: 2, arrives: "2027-02-28", leaves: "2027-03-02" },
    }),
  ).toHaveProperty("ok");
  const { result } = await visit(() => lodge.system.data.stays.list({ limit: 5 }));
  expect(result.items).toMatchObject([
    {
      name: "Asha",
      dormId: "loft",
      total: { minorUnits: 9000, currency: "GBP" },
      owed: { minorUnits: 9000 },
    },
  ]);
});

test("rolls back a short parcel and takes stock once when two volunteers retry", async ({
  local,
}) => {
  const { visit } = await local.site(food);
  await visit(async () => {
    const { accounts, data } = food.system;
    const { id: accountId } = await accounts.add({
      email: "desk@school.example",
      school: "St Mary's",
      tier: "partner",
    });
    const rice = await data.lots.create({ name: "Rice", left: 1 });
    const beans = await data.lots.create({ name: "Beans", left: 0 });
    const id = await food.system.batch(({ referrals, parcels }) => {
      const referralId = referrals.create({ accountId, family: "Okafor", people: 2 });
      return parcels.create({
        referralId,
        packed: false,
        items: [
          { stockId: rice.id, quantity: 1 },
          { stockId: beans.id, quantity: 1 },
        ],
      });
    });
    const parcel = await data.parcels.get({ id });
    assert.isNotNull(parcel);
    const status = async () => ({
      rice: (await data.lots.get({ name: "Rice" }))?.left,
      beans: (await data.lots.get({ name: "Beans" }))?.left,
      packed: (await data.parcels.get({ id }))?.packed,
      referral: (await data.referrals.get({ id: parcel.referralId }))?.status,
    });
    await expect(pack(parcel)).rejects.toMatchObject({ code: "out_of_range" });
    expect(await status()).toEqual({ rice: 1, beans: 0, packed: false, referral: "waiting" });
    await data.lots.update(beans.id, { left: 1 });
    const results = await Promise.allSettled([pack(parcel), pack(parcel)]);
    expect(results).toContainEqual({ status: "fulfilled", value: undefined });
    expect(results).toContainEqual({
      status: "rejected",
      reason: expect.objectContaining({ code: "condition" }),
    });
    expect(await status()).toEqual({ rice: 0, beans: 0, packed: true, referral: "packed" });
  });
});

test("refuses a stale guest list and rolls back the rest of its batch", async ({ local }) => {
  const site = defineSite({
    name: "School",
    timeZone: "Europe/London",
    languages: ["en"],
    data: {
      bookings: records({
        fields: {
          guests: field.list({
            fields: { name: field.text(), meal: field.select({ options: ["Fish", "Soup"] }) },
          }),
        },
      }),
    },
  });
  const { visit } = await local.site(site);
  await visit(async () => {
    const { bookings } = site.system.data;
    const first = await bookings.create({ guests: [{ name: "Sue", meal: "Fish" }] });
    const guests = first.guests.map((guest) => ({ ...guest, name: "Susan" }));
    const saved = await bookings.update(first, { guests });
    expect(saved.guests).toEqual([{ id: first.guests[0]?.id, name: "Susan", meal: "Fish" }]);

    await expect(bookings.update(first, { guests: first.guests })).rejects.toMatchObject({
      code: "condition",
    });
    await expect(
      site.system.batch(({ bookings }) => {
        bookings.create({ guests: [{ name: "Jo", meal: "Soup" }] });
        bookings.update(first, { guests: first.guests });
      }),
    ).rejects.toMatchObject({ code: "condition" });
    expect(await bookings.count()).toBe(1);
    const { id, version } = saved;
    await site.system.batch(({ bookings }) =>
      bookings.update({ id, version }, { guests: [...saved.guests, { name: "Jo", meal: "Soup" }] }),
    );
    expect((await bookings.get({ id }))?.guests).toMatchObject([
      { name: "Susan", meal: "Fish" },
      { name: "Jo", meal: "Soup" },
    ]);
  });
});

test("keeps the original record when an import repeats its external ID", async ({ local }) => {
  const { visit } = await local.site(food);
  await visit(async () => {
    const { lots } = food.system.data;
    const key = { id: "warehouse-27" };
    await lots.create({ name: "Beans", left: 3 }, key);
    const error = await lots
      .create({ name: "Rice", left: 10 }, key)
      .catch((cause: unknown) => cause);
    expect(refused(error, "duplicate", "full")).toBe(true);
    expect(refused(error, "full")).toBe(false);
    expect(refused(new Error("duplicate"), "duplicate")).toBe(false);
    expect(await lots.get(key)).toMatchObject({ name: "Beans", left: 3 });
    expect(await lots.count()).toBe(1);
  });
});

test("reopens a saved image and formatted report after a browser copies both", async ({
  local,
}) => {
  const site = defineSite({
    name: "School",
    timeZone: "Asia/Kolkata",
    languages: ["en-IN"],
    accounts: { join: "anyone" },
    email: { from: "desk@school.example" },
    data: {
      visits: records({
        owned: true,
        whenAccountDeleted: "delete",
        fields: {
          photo: field.image(),
          report: field.richText(),
          paid: field.money({ currency: "INR" }),
          starts: field.datetime(),
        },
      }),
    },
  });
  const { visit, open, runtime } = await local.site(site);
  const { result: owner } = await visit(() =>
    site.system.accounts.add({ email: "asha@school.example" }),
  );
  const cookie = `__Host-pakshi-session=${await runtime.signIn(owner.id)}`;
  const photo = new File(
    [
      Uint8Array.fromBase64(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAACAQAAAACx+ouKAAAADElEQVQI12NoYGgAAAIEAQEcETK/AAAAAElFTkSuQmCC",
      ),
    ],
    "boat.png",
    { type: "image/png" },
  );
  const { visits } = site.data;
  const { result: first } = await visit(
    () =>
      visits.create({
        photo,
        report: markdown("Sang **well**.\n\nMore next week."),
        starts: new Date("2027-06-01T03:30:00Z"),
        paid: money("250.50", "INR"),
      }),
    cookie,
  );
  const { result: copy } = await visit(
    () =>
      visits.create({
        photo: structuredClone(first.photo),
        report: structuredClone(first.report),
        starts: first.starts,
        paid: first.paid,
      }),
    cookie,
  );
  const { result } = await visit(() => visits.get({ id: copy.id }), cookie);
  assert.isNotNull(result);
  expect(result.paid).toMatchObject({ currency: "INR", minorUnits: 25_050 });
  expect(result.starts).toEqual(new Date("2027-06-01T03:30:00Z"));
  expect(renderToStaticMarkup(createElement(RichText, { value: result.report }))).toContain(
    "<p>Sang <strong>well</strong>.</p><p>More next week.</p>",
  );
  expect((await open(result.photo.url)).ok).toBe(false);
  const saved = await open(result.photo.url, { headers: { cookie } });
  expect(saved.status).toBe(200);
  expect(await saved.bytes()).toEqual(await photo.bytes());
});

it("writes a referral only for an active account with the verified address", async (context) => {
  const { visit, runtime } = await localSite(context, food);
  const email = "desk@school.example";
  const {
    result: { id },
  } = await visit(() => food.system.accounts.add({ email, school: "St Mary's", tier: "partner" }));
  const refer = (address: string) =>
    visit(() =>
      food.system.batch(
        ({ referrals }) => {
          referrals.create({ accountId: id, family: "Okafor", people: 2 });
        },
        { ifAccountsActive: [{ id, verifiedEmail: address }] },
      ),
    );
  await expect(refer(email)).rejects.toMatchObject({ code: "condition" });
  await runtime.signIn(id);
  await expect(refer("former@school.example")).rejects.toMatchObject({ code: "condition" });
  await refer(email);
  await visit(() => food.system.accounts.block(id));
  await expect(refer(email)).rejects.toMatchObject({ code: "condition" });
  expect((await visit(() => food.system.data.referrals.count())).result).toBe(1);
});
