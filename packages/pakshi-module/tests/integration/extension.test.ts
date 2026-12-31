import { defineExtension } from "@pakshi/module";
import { publish, saveDraft } from "@repo/data";
import { fromPakshi } from "@repo/definition/hosting";
import { Site } from "@repo/module/runtime";
import { content, defineSite, field, money, records } from "pakshi";
import { createSiteWorker, endHandlers, startHandlers } from "pakshi/worker";
import { expect, it, type TestContext } from "vitest";

import { openTheatre } from "../support/theatre.ts";

const seats = defineExtension({
  id: "pakshi-seats",
  needs: ["accounts", "payments", "email"],
  data: {
    halls: content({ fields: { name: field.text() } }),
    tickets: records({
      owned: true,
      whenAccountDeleted: "delete",
      fields: { hallId: field.reference({ to: "halls" }), row: field.number({ min: 1 }) },
    }),
  },
  events: { sold: { row: field.number(), at: field.datetime() } },
  setup(own, options: { rows: number }) {
    own.on("access.started", {
      name: "Count the tickets",
      async run() {
        await own.data.tickets.count();
      },
    });
    own.on("payment.paid", {
      name: "Tell the site what was sold",
      async run({ payment, created }) {
        for (const { row } of created.tickets)
          await own.emit("sold", { row, at: payment.paidAt ?? own.now() });
      },
    });
    return {
      mine: () => Array.fromAsync(own.data.tickets.all()),
      buy: async (hallId: string, row: number) => {
        if (row > options.rows) throw new Error(`There is no row ${row}.`);
        return own.payments.start({
          title: "A seat",
          amount: money(300, "MUR"),
          returnTo: "/",
          creates: { tickets: { hallId, row } },
        });
      },
    };
  },
});

async function openBoxOffice(context: TestContext) {
  const sold: { row: number; at: Date }[] = [];
  const theatre = await openTheatre(context, (provider) => {
    const site = defineSite({
      name: "Port Louis Theatre",
      timeZone: "Indian/Mauritius",
      languages: ["en-MU"],
      email: { from: "tickets@theatre.example" },
      accounts: { join: "anyone" },
      payments: { currencies: { MUR: provider } },
      data: { tickets: records({ fields: { note: field.text() } }) },
      extensions: { seats: seats({ rows: 12 }) },
    });
    startHandlers("seats.ts");
    try {
      site.on("seats.sold", {
        name: "Note the seat",
        run: ({ row, at }) => void sold.push({ row, at }),
      });
    } finally {
      endHandlers("seats.ts");
    }
    return {
      site,
      handler: {
        async fetch(request) {
          if (new URL(request.url).pathname === "/buy") {
            await site.system.data.tickets.create({ note: "Box office" });
            const { url } = await site.extensions.seats.buy("royal", 3);
            return new Response(url);
          }
          return Response.json({
            mine: await site.extensions.seats.mine(),
            office: await Array.fromAsync(site.system.data.tickets.all()),
          });
        },
      },
    };
  });
  return { theatre, sold };
}

it("sells a seat in the extension's hall and leaves the site's tickets alone", async (context) => {
  const { theatre, sold } = await openBoxOffice(context);
  const hall = { collection: "pakshi-seats/halls", id: "royal" };
  const { revision } = await theatre.during(
    saveDraft({ ...hall, language: null, revision: null, values: { name: "The Royal" } }),
  );
  await theatre.during(publish({ ...hall, revision, languages: ["en-MU"] }));
  await theatre.signIn("asha@home.example");
  const url = await (await theatre.page("/buy")).text();
  const tickets = async () => (await theatre.page("/tickets")).json();
  expect(await tickets()).toMatchObject({ mine: [], office: [{ note: "Box office" }] });

  const checkout = await theatre.checkout(url);
  theatre.company.pay(checkout);
  await theatre.comeBack(url);
  expect(theatre.company.paid).toMatchObject([{ cents: 30_000, currency: "MUR" }]);
  expect(await tickets()).toMatchObject({
    mine: [{ hallId: "royal", row: 3 }],
    office: [{ note: "Box office" }],
  });
  expect(sold).toEqual([{ row: 3, at: new Date("2027-03-10T09:00:00Z") }]);
  await theatre.signIn("ben@home.example");
  expect(await tickets()).toMatchObject({ mine: [] });
});

it("directs a handler without a visitor to the extension's business client", async (context) => {
  const { theatre } = await openBoxOffice(context);
  const count = Site.use(({ run }) =>
    run("event:pakshi-seats/access.started:Count the tickets", {
      eventId: "e3",
      account: { id: "asha" },
      collection: "halls",
      entryId: "royal",
    }),
  );
  await expect(theatre.during(count)).rejects.toMatchObject({
    _tag: "SiteFailed",
    message: expect.stringContaining("own.system.data.tickets"),
  });
});

const kiln = {
  name: "Kiln",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  data: {},
  email: { from: "hello@kiln.example" },
  payments: { currencies: { GBP: "stripe" } },
  shop: { deliverTo: ["GB"] },
} as const;

it.each(["order.paid", "product.published", "stock.changed", "account.joined"] as const)(
  "directs an extension listening for %s to the site's handler",
  (event) => {
    const dispatch = defineExtension({
      id: "kiln-dispatch",
      needs: ["shop", "payments", "accounts"],
      data: { slips: records({ fields: { productId: field.reference({ to: "shop/products" }) } }) },
      setup(own) {
        // @ts-expect-error Only the site receives this event.
        own.on(event, { name: "Prepare dispatch", run() {} });
        return {};
      },
    });

    expect(() =>
      defineSite({
        ...kiln,
        accounts: { join: "anyone" },
        extensions: { dispatch: dispatch({}) },
      }),
    ).toThrow(`site.on("${event}"`);
  },
);

function installDispatchListeningFor(event: string) {
  const dispatch = defineExtension({
    id: "kiln-dispatch",
    needs: ["shop", "payments"],
    data: {},
    events: { ready: { orderId: field.text() } },
    setup(own) {
      // @ts-expect-error An unchecked extension can try to register any name.
      own.on(event, { name: "Print the slip", run() {} });
      return {};
    },
  });
  return defineSite({ ...kiln, extensions: { dispatch: dispatch({}) } });
}

it("names the site's key when an extension tries to hear its own event", () => {
  expect(() => installDispatchListeningFor("ready")).toThrow('site.on("dispatch.ready"');
});

it.each(["payment.payed", "order.piad", "account.created"])(
  "does not suggest a site handler for an unavailable event like %s",
  (event) => {
    expect(() => installDispatchListeningFor(event)).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining("site.on(") }),
    );
  },
);

it("publishes under the extension's own collection name and sends the quoted prices to the site", async (context) => {
  const catalogue = defineExtension({
    id: "theatre",
    data: { shows: content({ fields: { title: field.text() } }) },
    events: { listed: { name: field.text(), price: field.price({ currencies: ["MUR"] }) } },
    setup(own) {
      own.on("content.published", {
        name: "List",
        async run({ collection }) {
          await own.emit("listed", { name: collection, price: { MUR: money(100, "MUR") } });
        },
      });
      return {};
    },
  });
  const offers: unknown[] = [];
  const theatre = await openTheatre(context, (provider) => {
    const site = defineSite({
      ...kiln,
      payments: { currencies: { MUR: provider } },
      extensions: { catalogue: catalogue({}) },
    });
    startHandlers("offers.ts");
    try {
      site.on("catalogue.listed", {
        name: "Advertise",
        run({ name, price }) {
          offers.push([name, price.MUR?.minorUnits, price.GBP]);
        },
      });
    } finally {
      endHandlers("offers.ts");
    }
    return { site, handler: { fetch: () => new Response("Programme") } };
  });
  const show = { collection: "theatre/shows", id: "show1" };
  const { revision } = await theatre.during(
    saveDraft({ ...show, language: null, revision: null, values: { title: "Matinee" } }),
  );
  await theatre.during(publish({ ...show, revision, languages: ["en-GB"] }));
  await theatre.deliver();
  expect(offers).toEqual([["shows", 10000, undefined]]);
});

it("keeps approval under the permanent extension ID when the site changes its key", async () => {
  const reviews = defineExtension({
    id: "reviews",
    permissions: { "tickets.approve": "Approve tickets" },
    data: {
      tickets: records({ fields: { approved: field.boolean({ default: false, staff: "read" }) } }),
    },
    setup(own) {
      own.action("tickets", "approve", {
        label: "Approve",
        needs: "tickets.approve",
        when: { approved: false },
        async run({ record }) {
          await own.system.data.tickets.update(record.id, { approved: true });
        },
      });
      return {};
    },
  });
  for (const key of ["desk", "office"]) {
    const site = defineSite({
      ...kiln,
      extensions: { [key]: reviews({}) },
      roles: {
        usher: { label: "Usher", can: ["reviews/tickets.read", "reviews/tickets.approve"] },
      },
    });
    const worker = createSiteWorker({ site, handler: { fetch: () => new Response() } });
    const response = await worker.fetch(
      new Request("https://kiln.example/pakshi/definition"),
      { PAKSHI: { fetch: async () => new Response() } },
      fromPakshi,
    );
    expect(await response.json()).toMatchObject({
      handlers: { actions: [{ name: "reviews/approve", needs: ["reviews/tickets.approve"] }] },
    });
  }
});

it("refuses two installations of the same extension ID", () => {
  const install = defineExtension({ id: "reviews", data: {}, setup: () => ({}) });
  expect(() =>
    defineSite({
      ...kiln,
      extensions: { desk: install({}), office: install({}) },
    }),
  ).toThrow(/reviews.*twice/u);
});

it("rejects an undeclared local need even when the site has a matching name", () => {
  const reviews = defineExtension({
    id: "reviews",
    data: {},
    setup(own) {
      own.tile("queue", {
        label: "Queue",
        // @ts-expect-error An unchecked package can miss a permission declaration.
        needs: "tickets.approve",
        run: () => ({ value: 0 }),
      });
      return {};
    },
  });
  const site = defineSite({
    ...kiln,
    permissions: { "tickets.approve": "Approve tickets" },
    extensions: { desk: reviews({}) },
  });
  expect(() => createSiteWorker({ site, handler: { fetch: () => new Response() } })).toThrow(
    /reviews\/queue.*reviews\/tickets.approve/u,
  );
});
