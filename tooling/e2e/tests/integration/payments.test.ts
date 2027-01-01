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
const approved: { id: string; approval: string | null; places: string[] }[] = [];
const transfers: { id: string; approval: string; reference: string; amount: string; at: Date }[] =
  [];
site.on("refund.approved", {
  name: "Release the seats",
  run({ payment, approval, removed }) {
    approved.push({ id: payment.id, approval, places: removed.bookings.map(({ name }) => name) });
  },
});
site.on("refund.succeeded", {
  name: "Record the transfer",
  run({ payment, approval, reference, amount, at }) {
    transfers.push({ id: payment.id, approval, reference, amount: amount.text, at });
  },
});
const local = await startTestSite(site, { now: "2027-01-01" });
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
  expect(await guest.run(() => site.system.data.bookings.all())).toEqual([]);
  expect((await local.emails()).filter(({ to }) => to === "asha@home.example")).toEqual([]);
  expect(await local.pay(asha.url)).toEqual({ returnedTo: "/thanks" });
  expect((await local.emails()).filter(({ to }) => to === "asha@home.example")).toMatchObject([
    {
      to: "asha@home.example",
      subject: "Your receipt: Evensong",
    },
  ]);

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
  expect(approved.filter(({ id }) => id === asha.id)).toEqual([
    { id: asha.id, approval: expect.any(String), places: ["asha"] },
  ]);
  const decision = approved.find(({ id }) => id === asha.id);
  expect(transfers.filter(({ id }) => id === asha.id)).toEqual([
    {
      id: asha.id,
      approval: decision?.approval,
      reference: expect.any(String),
      amount: "£12.50",
      at: expect.any(Date),
    },
  ]);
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
  const history = () => mira.run(() => Array.fromAsync(site.payments.all()));
  await local.advance(new Date("2027-01-31T23:59:00Z"));
  expect(await history()).toMatchObject([{ id, amount: { minorUnits: 100, currency: "GBP" } }]);
  await local.advance(new Date("2027-02-01T00:01:00Z"));
  await local.refund(id);
  expect(await history()).toMatchObject([
    {
      id,
      amount: { minorUnits: 100 },
      refunds: [{ amount: { minorUnits: 100 }, at: expect.any(Date) }],
    },
    {
      amount: { minorUnits: 800, currency: "GBP" },
      renewal: true,
      refunds: [],
      subscription: { opens: { songs: ["all"] } },
    },
  ]);
});

it("checks the employer's tax number against its billing address before a guest can pay", async () => {
  const guest = await local.visitor();
  const start = (number: string) =>
    guest.run(() =>
      site.payments.start({
        title: "Workshop",
        amount: money(120, "GBP"),
        returnTo: "/thanks",
        buyer: {
          email: "ann@home.example",
          billing: {
            name: "Rangrez Textiles",
            address: {
              line1: "14 Johari Bazar Road",
              city: "Jaipur",
              postcode: "302003",
              region: "RJ",
              country: "IN",
            },
            taxNumber: { name: "GSTIN", number },
          },
        },
      }),
    );
  await expect(start("27AABCR1234M1Z5")).rejects.toMatchObject({ code: "invalid" });
  const { id, url } = await start("08AABCR1234M1Z5");
  expect(await local.pay(url)).toEqual({ returnedTo: "/thanks" });
  expect(
    await guest.run(() => site.system.invoices.about({ source: "payments", sourceId: id })),
  ).toEqual([]);
  expect((await local.emails()).find(({ to }) => to === "ann@home.example")).toMatchObject({
    subject: "Your receipt: Workshop",
  });
});
