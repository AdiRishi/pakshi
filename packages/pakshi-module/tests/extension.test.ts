import { defineExtension } from "@pakshi/module";
import { fromPakshi } from "@repo/definition/hosting";
import type { CallMessage, Json } from "@repo/definition/wire";
import { content, defineSite, field, money, records } from "pakshi";
import { createSiteWorker, endHandlers, startHandlers } from "pakshi/worker";
import { expect, it } from "vitest";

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

it("keeps an extension's data, sales and events under its own name", async () => {
  const site = defineSite({
    name: "Port Louis Theatre",
    timeZone: "Indian/Mauritius",
    languages: ["en-MU"],
    email: { from: "tickets@theatre.example" },
    accounts: { join: "anyone" },
    payments: { currencies: { MUR: "mips" } },
    data: { tickets: records({ fields: { note: field.text() } }) },
    extensions: { seats: seats({ rows: 12 }) },
  });
  const sold: number[] = [];
  startHandlers("seats.ts");
  site.on("seats.sold", {
    name: "Note the seat",
    run: ({ row, at }) => void sold.push(row, at.getUTCFullYear()),
  });
  endHandlers("seats.ts");

  const calls: CallMessage[] = [];
  const env = {
    PAKSHI: {
      fetch: async (request: Request) => {
        const call: CallMessage = await request.json();
        calls.push(call);
        return Response.json({ ok: { id: "p1", url: "https://theatre.example/pakshi/pay/p1" } });
      },
    },
  };
  const worker = createSiteWorker({
    site,
    handler: { fetch: async () => Response.json(await site.extensions.seats.buy("h1", 3)) },
  });
  const askSite = async (path: string, body?: { handler: string; input: Json }) => {
    const response = await worker.fetch(
      new Request(`https://theatre.example/pakshi/${path}`, {
        method: "POST",
        body: JSON.stringify({ ...body, run: "e1" }),
      }),
      env,
      fromPakshi,
    );
    return response.json();
  };

  await worker.fetch(new Request("https://theatre.example/"), env);
  await askSite("handle", {
    handler: "event:pakshi-seats/payment.paid:Tell the site what was sold",
    input: {
      eventId: "e1",
      payment: { paidAt: { $date: "2027-02-14T09:00:00.000Z" }, opens: null, for: null },
      created: { "pakshi-seats/tickets": [{ id: "t1", row: 3 }] },
    },
  });
  expect(calls).toMatchObject([
    {
      call: "payments.start",
      extension: "pakshi-seats",
      input: {
        amount: { $money: [30_000, "MUR"] },
        creates: { "pakshi-seats/tickets": [{ hallId: "h1", row: 3 }] },
      },
    },
    {
      call: "events.emit",
      extension: "pakshi-seats",
      input: {
        event: "seats.sold",
        values: { row: 3, at: { $date: "2027-02-14T09:00:00.000Z" } },
      },
    },
  ]);

  // Nobody visits in a handler, so an extension has to ask as the business there too.
  const started = { eventId: "e3", accountId: "a1", opens: {} };
  expect(
    await askSite("handle", {
      handler: "event:pakshi-seats/access.started:Count the tickets",
      input: started,
    }),
  ).toMatchObject({ failed: expect.stringContaining("Use own.system.data.tickets.") });

  await askSite("handle", {
    handler: "event:seats.sold:Note the seat",
    input: { eventId: "e2", row: 3, at: { $date: "2027-02-14T09:00:00.000Z" } },
  });
  expect(sold).toEqual([3, 2027]);

  expect(await askSite("definition")).toMatchObject({
    collections: {
      tickets: { fields: { note: { kind: "text" } } },
      "pakshi-seats/halls": { made: "content" },
      "pakshi-seats/tickets": { fields: { hallId: { to: "pakshi-seats/halls" } } },
    },
    handlers: {
      events: [
        { event: "pakshi-seats/access.started", name: "Count the tickets" },
        { event: "pakshi-seats/payment.paid", name: "Tell the site what was sold" },
        { event: "seats.sold", name: "Note the seat" },
      ],
    },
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
