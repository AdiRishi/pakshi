import { content, defineSite, field, form, money, records } from "pakshi";
import { expect, it } from "vitest";

import { test } from "../support/local.ts";
import { inHandlers, openSite } from "../support/site-worker.ts";

const school = {
  name: "School",
  timeZone: "Europe/London",
  languages: ["en"],
  email: { from: "desk@school.example" },
  data: {},
} as const;

test("delivers the original offer after the school changes venues and currencies", async ({
  local,
}) => {
  const previous = defineSite({
    ...school,
    events: {
      "seat.offered": {
        venue: field.select({ options: ["Pier"] }),
        price: field.price({ currencies: ["GBP", "EUR"] }),
      },
    },
  });
  const current = defineSite({
    ...school,
    events: {
      "seat.offered": {
        venue: field.select({ options: ["Hall"] }),
        price: field.price({ currencies: ["EUR", "INR"] }),
        note: field.text({ optional: true, default: "Welcome" }),
      },
    },
  });
  const received: unknown[] = [];
  inHandlers(() => {
    previous.on("seat.offered", { name: "Notify", run() {} });
    current.on("seat.offered", {
      name: "Notify",
      run({ eventId, venue, price, note }) {
        received.push([
          eventId,
          venue,
          price.GBP?.minorUnits,
          price.EUR?.minorUnits,
          price.INR,
          note,
        ]);
      },
    });
  });
  const { runtime, visit, readDefinition } = await local.site(current);
  const old = openSite(previous, { runtime: runtime.ask });
  await runtime.use(await old.readDefinition());
  await old.visit(() =>
    previous.emit("seat.offered", {
      venue: "Pier",
      price: { GBP: money(15, "GBP"), EUR: money(18, "EUR") },
    }),
  );
  await runtime.settle();
  expect(received).toEqual([[expect.any(String), "Pier", 1500, 1800, undefined, null]]);

  await runtime.use(await readDefinition());
  await expect(
    visit(() =>
      current.emit("seat.offered", {
        // @ts-expect-error Only an old offer can name the pier.
        venue: "Pier",
        price: { EUR: money(18, "EUR"), INR: money(1500, "INR") },
      }),
    ),
  ).rejects.toMatchObject({ code: "invalid" });
});

it("refuses a missing answer inside a saved list even when the new field has a default", async () => {
  const site = defineSite({
    ...school,
    events: {
      "class.booked": {
        guests: field.list({
          fields: { name: field.text(), venue: field.text({ default: "Hall" }) },
        }),
      },
    },
  });
  const sent: string[] = [];
  inHandlers(() =>
    site.on("class.booked", {
      name: "Send",
      run({ eventId }) {
        sent.push(eventId);
      },
    }),
  );
  const { handle } = openSite(site);
  const result = await handle(
    "event:class.booked:Send",
    { eventId: "e1", guests: [{ id: "g1", name: "Anu" }] },
    "e1",
  );
  expect(sent).toEqual([]);
  expect(result).toMatchObject({ failed: expect.stringContaining("guests[0].venue") });
});

it("keeps the submission ID and past choice and supplies an empty optional list", async () => {
  const site = defineSite({
    ...school,
    data: {
      applications: form({
        fields: {
          venue: field.select({ options: ["Hall"] }),
          guests: field.list({ optional: true, fields: { name: field.text() } }),
        },
      }),
    },
  });
  const received: unknown[] = [];
  inHandlers(() =>
    site.on("form.submitted", {
      name: "File",
      run(event) {
        received.push(event);
      },
    }),
  );
  const { handle } = openSite(site);
  const submission = {
    eventId: "e2",
    collection: "applications",
    record: { id: "s1", venue: "Pier" },
  };
  expect(await handle("event:form.submitted:File", submission, "e2")).toEqual({ ok: null });
  expect(received).toEqual([{ ...submission, record: { id: "s1", venue: "Pier", guests: [] } }]);
  const wrong = { ...submission, record: { id: "s2", venue: ["Hall"] } };
  expect(await handle("event:form.submitted:File", wrong)).toMatchObject({
    failed: expect.stringContaining("applications.venue"),
  });
});

it("reads the published language and single price even after both leave the site", async () => {
  const site = defineSite({
    ...school,
    data: { classes: content({ fields: { price: field.price({ currencies: ["INR"] }) } }) },
  });
  const received: unknown[] = [];
  inHandlers(() =>
    site.on("content.published", {
      name: "Index",
      run({ language, entry }) {
        received.push([language, entry.language, entry.price.currency, entry.price.minorUnits]);
      },
    }),
  );
  const { handle } = openSite(site);
  const publication = { eventId: "e3", collection: "classes", language: "fr", first: false };
  const entry = { id: "c1", language: "fr", languages: ["fr"], price: { $money: [1800, "EUR"] } };
  const key = "event:content.published:Index";
  expect(await handle(key, { ...publication, entry }, "e3")).toEqual({ ok: null });
  expect(
    await handle(key, { ...publication, entry: { ...entry, price: { EUR: entry.price } } }),
  ).toMatchObject({ failed: expect.stringContaining("classes.price") });
  expect(received).toEqual([["fr", "fr", "EUR", 1800]]);
});

it("checks the records in a payment before granting access", async () => {
  const site = defineSite({
    ...school,
    payments: { currencies: { GBP: "stripe" } },
    data: { bookings: records({ fields: { student: field.text() } }) },
  });
  const enrolled: string[] = [];
  inHandlers(() =>
    site.on("payment.paid", {
      name: "Enrol",
      run({ created }) {
        for (const booking of created.bookings) enrolled.push(booking.student);
      },
    }),
  );
  const { handle } = openSite(site);
  const result = await handle(
    "event:payment.paid:Enrol",
    {
      eventId: "e4",
      payment: { id: "p1", opens: null, for: null, subscription: null },
      created: { bookings: [{ id: "b1", student: "Anu" }, { id: "b2" }] },
    },
    "e4",
  );
  expect(enrolled).toEqual([]);
  expect(result).toMatchObject({ failed: expect.stringContaining("bookings[1].student") });
});

it("delivers refunded bookings without their deleted form answers", async () => {
  const site = defineSite({
    ...school,
    payments: { currencies: { GBP: "stripe" } },
    data: {
      bookings: records({ fields: { student: field.text() } }),
      requests: form({
        fields: {
          bookingId: field.reference({ to: "bookings", whenDeleted: "delete" }),
          needs: field.text(),
        },
      }),
    },
  });
  const received: unknown[] = [];
  inHandlers(() =>
    site.on("payment.refunded", {
      name: "Free seats",
      run({ removed }) {
        received.push(removed);
      },
    }),
  );
  const { handle } = openSite(site);
  await handle(
    "event:payment.refunded:Free seats",
    {
      eventId: "refund",
      payment: { id: "p1", opens: null, for: null, subscription: null },
      amount: { $money: [2000, "GBP"] },
      removed: {
        bookings: [{ id: "b1", student: "Anu" }],
        requests: [{ id: "r1", bookingId: "b1", needs: "Ramp access" }],
      },
    },
    "refund",
  );
  expect(received).toEqual([{ bookings: [{ id: "b1", student: "Anu" }] }]);
});

it("requires complete details on sign-in but allows invitations and access before sign-in", async () => {
  const site = defineSite({
    ...school,
    accounts: {
      join: "anyone",
      fields: { school: field.text(), level: field.text({ default: "First" }) },
    },
    data: { courses: content({ fields: { title: field.text() } }) },
  });
  const received: unknown[] = [];
  inHandlers(() => {
    site.on("account.created", {
      name: "Welcome",
      run({ account }) {
        received.push(account);
      },
    });
    site.on("account.joined", {
      name: "Welcome",
      run({ account }) {
        received.push(account);
      },
    });
    site.on("access.started", {
      name: "Welcome",
      run({ account }) {
        received.push(account);
      },
    });
  });
  const { handle } = openSite(site);
  const account = { id: "p1", email: "mira@school.example", language: "fr", school: null };
  const created = "event:account.created:Welcome";
  await handle(created, { eventId: "invite", needsDetails: true, account });
  await handle("event:access.started:Welcome", {
    eventId: "grant",
    collection: "courses",
    entryId: "all",
    account,
  });
  const complete = { ...account, school: "Greenwood" };
  expect(
    await handle(created, { eventId: "new", needsDetails: false, account: complete }),
  ).toMatchObject({ failed: expect.stringContaining("account.level") });
  expect(
    await handle("event:account.joined:Welcome", { eventId: "joined", account: complete }),
  ).toMatchObject({ failed: expect.stringContaining("account.level") });
  expect(received).toEqual([account, account]);
});

it("checks merchant fields on both product events and leaves private fields out", async () => {
  const site = defineSite({
    ...school,
    payments: { currencies: { GBP: "stripe" } },
    shop: {
      deliverTo: ["GB"],
      fields: { maker: field.text(), cost: field.number({ private: true }) },
    },
  });
  const received: unknown[] = [];
  inHandlers(() => {
    for (const event of ["product.published", "product.unpublished"] as const)
      site.on(event, {
        name: "Index",
        run({ product, language }) {
          received.push([language, product.maker]);
        },
      });
  });
  const { handle } = openSite(site);
  const previous = { eventId: "e5", language: "fr", product: { id: "p1", maker: "Anu" } };
  await handle("event:product.published:Index", previous);
  expect(
    await handle("event:product.unpublished:Index", { ...previous, product: { id: "p1" } }),
  ).toMatchObject({ failed: expect.stringContaining("product.maker") });
  expect(received).toEqual([["fr", "Anu"]]);
});

it("distinguishes a changed currency or wire type from a retired choice", async () => {
  const site = defineSite({
    ...school,
    events: {
      "offer.accepted": {
        fee: field.money({ currency: "GBP" }),
        total: field.money({ currency: ["GBP", "INR"] }),
        receipt: field.json(),
      },
    },
  });
  const received: unknown[] = [];
  inHandlers(() =>
    site.on("offer.accepted", {
      name: "File",
      run({ total, receipt }) {
        received.push([total.currency, receipt]);
      },
    }),
  );
  const { handle } = openSite(site);
  const key = "event:offer.accepted:File";
  const offer = {
    eventId: "e6",
    fee: { $money: [500, "GBP"] },
    total: { $money: [2000, "EUR"] },
    receipt: { $json: { $date: "as written" } },
  };
  expect(await handle(key, { ...offer, fee: offer.total })).toMatchObject({
    failed: expect.stringContaining("offer.accepted.fee"),
  });
  expect(await handle(key, { ...offer, receipt: { $date: "2027-01-01T00:00:00Z" } })).toMatchObject(
    { failed: expect.stringContaining("offer.accepted.receipt") },
  );
  expect(await handle(key, offer)).toEqual({ ok: null });
  expect(received).toEqual([["EUR", { $date: "as written" }]]);
});

it("checks nested fields in a published text before a handler reads the title", async () => {
  const site = defineSite({
    ...school,
    data: {
      news: content({
        fields: {
          title: field.text(),
          story: field.richText({ blocks: { photo: { cover: field.image() } } }),
        },
      }),
    },
  });
  const titles: string[] = [];
  inHandlers(() =>
    site.on("content.published", {
      name: "Announce",
      run({ entry }) {
        titles.push(entry.title);
      },
    }),
  );
  const { handle } = openSite(site);
  const block = {
    type: "block",
    attrs: { id: "b1", block: "photo", values: { cover: "old.jpg" } },
  };
  const story = { $text: { document: { type: "doc", content: [block] }, plain: "" } };
  const result = await handle("event:content.published:Announce", {
    eventId: "e7",
    collection: "news",
    language: "en",
    first: true,
    entry: { id: "n1", title: "New classes", language: "en", languages: ["en"], story },
  });
  expect(titles).toEqual([]);
  expect(result).toMatchObject({ failed: expect.stringContaining("story[0].cover") });
});

it("keeps a generated transcript empty when its recording had been replaced", async () => {
  const site = defineSite({
    ...school,
    data: {
      talks: content({
        fields: { audio: field.file(), words: field.transcript({ from: "audio" }) },
      }),
    },
  });
  const received: unknown[] = [];
  inHandlers(() =>
    site.on("content.published", {
      name: "Index",
      run({ entry }) {
        received.push([entry.audio.name, entry.words]);
      },
    }),
  );
  const { handle } = openSite(site);
  const audio = {
    $stored: { id: "f1", name: "talk.mp3", url: "/talk", type: "audio/mpeg", bytes: 1000 },
  };
  const result = await handle("event:content.published:Index", {
    eventId: "e8",
    collection: "talks",
    language: "en",
    first: false,
    entry: { id: "t1", language: "en", languages: ["en"], audio, words: null },
  });
  expect(result).toEqual({ ok: null });
  expect(received).toEqual([["talk.mp3", null]]);
});
