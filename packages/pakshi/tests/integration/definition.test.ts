import { siteFormat } from "@repo/definition";
import { content, defineSite, field, records } from "pakshi";
import { extensionFrom } from "pakshi/extension";
import { expect, it } from "vitest";

import { inHandlers, openSite } from "../support/site-worker.ts";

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

  expect(await openSite(site).readDefinition()).toMatchObject({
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
    secrets: ["SMS_KEY", "RESEND_KEY"],
    handlers: {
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
          SMS_KEY !== "sms-1" || to === "busy@x.example"
            ? { retry: true }
            : to === "gone@x.example"
              ? { refused: "No such address." }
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
    ok: { refused: "No such address." },
  });
});

it("writes the scope and the reference's original storage name into a release", async () => {
  const site = defineSite({
    ...basics,
    data: {
      branches: records({ fields: { name: field.text() } }),
      requests: records({
        fields: { branchId: field.reference({ to: "branches", renamedFrom: "officeId" }) },
        staffScope: "branchId",
      }),
    },
  });
  expect((await openSite(site).readDefinition()).collections.requests).toMatchObject({
    staffScope: "branchId",
    fields: { branchId: { kind: "reference", to: "branches", renamedFrom: "officeId" } },
  });
});

it("refuses a scope supplied by an extension", () => {
  const data = {
    branches: records({ fields: { name: field.text() } }),
    requests: records({
      fields: { branchId: field.reference({ to: "branches" }) },
      staffScope: "branchId",
    }),
  };
  const parts = { id: "desk", data, needs: [], events: {}, setup: () => ({}) };
  expect(() =>
    defineSite({ ...basics, data: {}, extensions: { desk: extensionFrom(parts) } }),
  ).toThrow(/desk\/requests\.staffScope/u);
});

it("refuses a misplaced staffScope before building the account fields", () => {
  const options = { join: "anyone", staffScope: "branchId" } as const;
  expect(() =>
    defineSite({
      ...basics,
      data: {},
      email: { from: "owner@example.com" },
      // @ts-expect-error Accounts do not support staffScope.
      accounts: { ...options },
    }),
  ).toThrow(/accounts.staffScope/u);
});

it("preserves the order of the views and the fields of each table in a release", async () => {
  const site = defineSite({
    ...basics,
    data: {
      repairs: records({
        fields: {
          item: field.text(),
          status: field.select({ options: ["New", "Fixed"] }),
          due: field.date(),
        },
        views: [{ board: "status" }, { table: ["item", "due", "status"] }, { calendar: "due" }],
      }),
      lessons: content({
        fields: {
          topic: field.text(),
          audio: field.file({ types: ["audio/mpeg"] }),
          day: field.date(),
        },
        views: [{ table: ["day", "audio"] }],
      }),
    },
  });
  const { collections } = await openSite(site).readDefinition();
  expect(collections.repairs?.views).toEqual([
    { board: "status" },
    { table: ["item", "due", "status"] },
    { calendar: "due" },
  ]);
  expect(collections.lessons?.views).toEqual([{ table: ["day", "audio"] }]);
});
