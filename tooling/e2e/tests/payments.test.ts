import { content, defineSite, field, money, records } from "pakshi";
import { startTestSite } from "pakshi/testing";
import { afterAll, expect, it } from "vitest";

const site = defineSite({
  name: "A choir",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  email: { from: "hello@choir.example" },
  accounts: { join: "anyone" },
  payments: { currencies: { GBP: "stripe" } },
  data: {
    songs: content({ fields: { title: field.text() } }),
    evenings: records({ fields: { title: field.text(), places: field.number({ min: 0 }) } }),
    bookings: records({
      fields: { eveningId: field.reference({ to: "evenings" }), name: field.text() },
      capacity: { max: { eveningId: "places" } },
    }),
  },
});
const local = await startTestSite(site);
afterAll(() => local.stop());

it("sells the last place once, and frees it again with a refund", async () => {
  const guest = await local.visitor();
  const evening = await guest.run(async () =>
    site.system.data.evenings.create({ title: "Evensong", places: 1 }),
  );
  const book = async (name: string) =>
    (await local.visitor()).run(async () =>
      site.payments.start({
        title: "Evensong",
        amount: money(12.5, "GBP"),
        returnTo: "/thanks",
        buyer: { email: `${name}@home.example` },
        creates: { bookings: { eveningId: evening.id, name } },
      }),
    );
  const asha = await book("asha");
  await expect(book("ravi")).rejects.toMatchObject({ code: "full" });
  expect(await local.pay(asha.url, "declined")).toEqual({ returnedTo: "/" });
  expect(await local.pay(asha.url)).toEqual({ returnedTo: "/thanks" });
  expect((await local.emails()).at(-1)).toMatchObject({
    to: "asha@home.example",
    subject: "Your receipt: Evensong",
  });

  await guest.run(async () => {
    const [booking] = (await site.system.data.bookings.list({ limit: 10 })).items;
    expect(booking).toMatchObject({ name: "asha", paymentId: asha.id });
    const paidFor = { bookings: booking?.id ?? "" };
    expect(await site.payments.list(paidFor)).toEqual([]);
    expect(await site.system.payments.list(paidFor)).toMatchObject([
      { status: "paid", buyer: { name: null }, amount: { minorUnits: 1250 } },
    ]);
    await expect(site.payments.refund(paidFor)).rejects.toMatchObject({ code: "not_found" });
    expect(await site.data.bookings.left({ eveningId: evening.id })).toBe(0);
    expect(await site.payments.get(asha.id)).toBeNull();
    expect(await site.system.payments.get(asha.id)).toMatchObject({
      buyer: { email: "asha@home.example" },
    });
  });
  await local.refund(asha.id);
  await guest.run(async () => {
    expect((await site.system.data.bookings.list({ limit: 10 })).items).toEqual([]);
    expect(await site.data.bookings.left({ eveningId: evening.id })).toBe(1);
  });
});

it("sells the first month for less, and lists both payments with what went back", async () => {
  const mira = await local.visitor({ email: "mira@choir.example" });
  const { id, url } = await mira.run(async () =>
    site.payments.start({
      title: "Membership",
      amount: money(8, "GBP"),
      first: money(1, "GBP"),
      every: "month",
      opens: { songs: "all" },
      returnTo: "/songs",
    }),
  );
  await local.pay(url);
  await local.advance("40 days");
  await local.refund(id);
  const payments = await mira.run(async () => Array.fromAsync(site.payments.all()));
  expect(payments).toMatchObject([
    {
      id,
      amount: { minorUnits: 100 },
      refunds: [{ amount: { minorUnits: 100 }, at: expect.any(Date) }],
    },
    {
      amount: { minorUnits: 800 },
      renewal: true,
      refunds: [],
      subscription: { opens: { songs: ["all"] } },
    },
  ]);
});

it("renews a membership, and ends it a week after the card fails", async () => {
  const ravi = await local.visitor({ email: "ravi@choir.example" });
  const { url } = await ravi.run(async () =>
    site.payments.start({
      title: "Membership",
      amount: money(8, "GBP"),
      every: "month",
      opens: { songs: "all" },
      returnTo: "/songs",
    }),
  );
  const mayOpen = () => ravi.run(async () => site.access.has("songs", "all"));
  await local.pay(url);
  expect(await mayOpen()).toBe(true);
  await local.advance("40 days");
  expect(await mayOpen()).toBe(true);
  const [plan] = await ravi.run(async () => site.payments.subscriptions());
  expect(plan).toMatchObject({ title: "Membership", renewal: "automatic" });

  local.declineRenewals();
  await local.advance("25 days");
  expect(await mayOpen()).toBe(true);
  await local.advance("5 days");
  expect(await mayOpen()).toBe(false);
  expect((await local.emails()).at(-1)).toMatchObject({ subject: '"Membership" has ended' });
});
