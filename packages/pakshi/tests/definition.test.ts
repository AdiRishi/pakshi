import { siteFormat } from "@repo/definition";
import { content, defineSite, field, records } from "pakshi";
import { extensionFrom } from "pakshi/extension";
import { expect, it } from "vitest";

import { inHandlers, openSite } from "./support/site-worker.ts";

const basics = { name: "x", timeZone: "Europe/London", languages: ["en-GB"] } as const;

it("keeps the labels of blocks beside their fields, also when a field is called label", async () => {
  const words = field.text();
  const blocks = { quote: { label: "Citation", fields: { words } }, link: { label: words } };
  const site = defineSite({
    ...basics,
    data: {
      stories: content({
        fields: { body: field.richText({ blocks }), parts: field.blocks({ types: blocks }) },
      }),
    },
  });
  const text = { kind: "text" };
  const kept = { labels: { quote: "Citation" } };
  const types = { quote: { words: text }, link: { label: text } };
  expect((await openSite(site).readDefinition()).collections.stories?.fields).toEqual({
    body: { kind: "richText", blocks: types, ...kept },
    parts: { kind: "blocks", types, ...kept },
  });
});

it("lets a field of an extension point at a product of the site's shop", async () => {
  const to = (name: string) => field.reference({ to: name });
  const data = {
    lists: records({ fields: { title: field.text() } }),
    wishes: records({ fields: { listId: to("lists"), productId: to("shop/products") } }),
  };
  const needs = ["shop"] as const;
  const parts = { id: "acme-wishes", data, needs, events: {}, setup: () => ({}) };
  const site = defineSite({
    ...basics,
    data: {},
    email: { from: "hello@saanjh.example" },
    payments: { currencies: { GBP: "stripe" } },
    shop: { deliverTo: ["GB"] },
    extensions: { wishes: extensionFrom(parts) },
  });
  const { collections } = await openSite(site).readDefinition();
  expect(collections["acme-wishes/wishes"]?.fields).toMatchObject({
    listId: { to: "acme-wishes/lists" },
    productId: { to: "shop/products" },
  });
});

it("writes the definition down as data, with the secrets of its email provider", async () => {
  const site = defineSite({
    ...basics,
    email: {
      from: "hello@saanjh.example",
      provider: { secrets: ["RESEND_KEY"], send: async () => {} },
    },
    secrets: ["SMS_KEY"],
    data: {
      classes: content({ fields: { title: field.text(), places: field.number() } }),
      bookings: records({
        fields: { classId: field.reference({ to: "classes" }), day: field.date() },
        unique: ["day", ["classId", "day"]],
        capacity: { max: { classId: "places" }, where: { day: { gte: "2027-01-01" } } },
      }),
    },
  });
  inHandlers(() => {
    site.webhook("delivery", {
      signedWith: { secret: "SMS_KEY", as: "standard" },
      run: () => {},
    });
    site.job("remind", { cron: "0 6 * * *", run: () => {} });
    site.action("bookings", "move", {
      label: "Move",
      needs: "bookings.edit",
      run: () => {},
      input: { to: field.date() },
    });
  });

  expect(await openSite(site).readDefinition()).toEqual({
    ...basics,
    format: siteFormat,
    email: { from: "hello@saanjh.example", provider: "site" },
    collections: {
      classes: {
        made: "content",
        fields: { title: { kind: "text" }, places: { kind: "number" } },
      },
      bookings: {
        made: "records",
        fields: { classId: { kind: "reference", to: "classes" }, day: { kind: "date" } },
        unique: [["day"], ["classId", "day"]],
        capacity: [{ max: { classId: "places" }, where: { day: { gte: "2027-01-01" } } }],
      },
    },
    pages: {},
    secrets: ["SMS_KEY", "RESEND_KEY"],
    handlers: {
      events: [],
      webhooks: ["delivery"],
      jobs: [{ name: "remind", cron: "0 6 * * *" }],
      actions: [
        {
          collection: "bookings",
          name: "move",
          label: "Move",
          needs: ["bookings.edit"],
          input: { to: { kind: "date" } },
        },
      ],
      checks: [],
      reports: [],
      pages: [],
      tiles: [],
      workflows: [],
    },
  });
});

it("passes through the email provider's acceptance, refusal and retry request", async () => {
  const site = defineSite({
    ...basics,
    email: {
      from: "hello@saanjh.example",
      provider: {
        secrets: ["SMS_KEY"],
        send: async ({ to }: { to: string }, { SMS_KEY }: { SMS_KEY: string }) =>
          to === "busy@x.example"
            ? { retry: true }
            : to === "gone@x.example"
              ? { refused: `No such address for ${SMS_KEY}.` }
              : undefined,
      },
    },
    data: {},
  });
  const { handle } = openSite(site);

  expect(await handle("provider:email.send", { to: "asha@x.example" })).toEqual({ ok: null });
  expect(await handle("provider:email.send", { to: "busy@x.example" })).toEqual({
    ok: { retry: true },
  });
  expect(await handle("provider:email.send", { to: "gone@x.example" })).toEqual({
    ok: { refused: "No such address for sms-1." },
  });
});

it.each([
  [
    "a path without its slug",
    () => defineSite({ ...basics, data: { talks: content({ path: "/talks/$slug", fields: {} }) } }),
    'Add slug: field.slug({ from: "title" }) to its fields',
  ],
  [
    "a reference in a list to nothing",
    () => {
      const lines = field.list({ fields: { roomId: field.reference({ to: "rooms" }) } });
      return defineSite({ ...basics, data: { menus: records({ fields: { lines } }) } });
    },
    'menus.lines.roomId points at "rooms", but there is no collection "rooms". The site has menus.',
  ],
  [
    "an event with the name of an extension's",
    () => {
      const sold = { sold: {} };
      const parts = { id: "acme-seats", data: {}, needs: [], events: sold, setup: () => ({}) };
      return defineSite({
        ...basics,
        data: {},
        events: { "seats.sold": {} },
        extensions: { seats: extensionFrom(parts) },
      });
    },
    'Events that start with "seats." come from the extension "seats".',
  ],
  [
    "a schedule that never comes",
    () =>
      inHandlers(() =>
        defineSite({ ...basics, data: {} }).job("tidy", { cron: "0 0 30 2 *", run: () => {} }),
      ),
    'The job "tidy" has the schedule "0 0 30 2 *", which nobody can read or which never comes.',
  ],
  [
    "two handlers of one event with the same name",
    () =>
      inHandlers(() => {
        const site = defineSite({ ...basics, data: {} });
        for (const run of [() => {}, () => {}])
          site.on("content.published", { name: "Send the news", run });
      }),
    'Two handlers of content.published have the name "Send the news". Give one of them another name.',
  ],
  [
    "a handler that isn't in src/handlers",
    () =>
      defineSite({ ...basics, data: {} }).on("content.published", { name: "Tell", run: () => {} }),
    "site.on only works at the top of a file in src/handlers.",
  ],
])("stops when the site starts, for %s", (_mistake, start, advice) => {
  expect(start).toThrow(advice);
});

it("says how to turn on a feature that is off", () => {
  const site = defineSite({ ...basics, data: {} });
  expect(() => site.payments).toThrow(
    'Add payments: { currencies: { GBP: "stripe" } } to defineSite in src/site.ts.',
  );
});

it("says what to write for a name from another tool, where the compiler lets the call through", () => {
  // oxlint-disable-next-line typescript/no-deprecated -- The wrong name is what this is about.
  expect(() => field.email()).toThrow('Use field.text({ format: "email" }).');
});
