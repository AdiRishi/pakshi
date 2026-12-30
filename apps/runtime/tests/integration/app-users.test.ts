import { shopCollections } from "@repo/definition";
import { appUserHeader, type AppUser, type Json } from "@repo/definition/wire";
import { exports } from "cloudflare:workers";
import { expect, it } from "vitest";

import {
  askAsSite,
  listing,
  onSite,
  openAsColleague,
  openAsOwner,
  openSite,
  siteOf,
  setPrices,
} from "../support/studio.ts";

const asha = { id: "user_asha", email: "asha@school.example", name: "आशा", emailVerified: true };
const art = { collection: "courses", id: "art" };
const ask = async (call: string, input: Json, user?: AppUser) =>
  (await askAsSite(call, input, null, user)).json();
const visit = async (user: AppUser) => {
  const { ok } = await (
    await askAsSite("accounts.current", {}, null, user)
  ).json<{ ok: { id: string } }>();
  return ok;
};

const openApp = () =>
  openSite(
    siteOf({
      accounts: { join: "app", signInWith: [], fields: {} },
      pages: { signIn: "/enter" },
      collections: {
        courses: { made: "content", fields: {} },
        questions: { made: "form", fields: { message: { kind: "text" } } },
        replies: {
          made: "form",
          fields: { email: { kind: "text", format: "email" }, message: { kind: "text" } },
        },
      },
    }),
  );

it("keeps access with the app's ID when people share or reuse an address", async () => {
  await openApp();
  const { id } = await visit(asha);
  await ask("access.give", { accountId: id, opens: { courses: "art" }, until: null });
  const ravi = { ...asha, id: "user_ravi" };
  expect(await ask("access.has", art, ravi)).toEqual({ ok: false });
  expect(await ask("accounts.get", { by: { email: asha.email } })).toMatchObject({
    refused: { code: "invalid" },
  });
  const moved = { ...asha, email: "asha@home.example" };
  expect(await ask("access.has", art, moved)).toEqual({ ok: true });
  expect(await ask("accounts.get", { by: { userId: asha.id } })).toMatchObject({
    ok: { id, email: moved.email, name: "आशा" },
  });
  expect(await ask("access.has", art, ravi)).toEqual({ ok: false });
});

it("lets staff see an app user without an address and erase them through the same rules as the app", async () => {
  await openApp();
  const user = { ...asha, email: null, emailVerified: false };
  const { id } = await visit(user);
  const staff = await openAsOwner();
  const opened = await staff.call("accounts.open", { id });
  expect(opened).toMatchObject({ userId: user.id, email: null, hasAccount: true });
  await expect(staff.call("accounts.invite", { id })).rejects.toMatchObject({
    code: "not_allowed",
  });
  await expect(
    staff.call("accounts.change", { id, version: opened.version, values: { name: "Other" } }),
  ).rejects.toMatchObject({ code: "invalid" });
  await ask("access.give", { accountId: id, opens: { courses: "art" }, until: null });
  await ask("accounts.delete_user", { userId: user.id });
  await expect(staff.call("accounts.open", { id })).rejects.toMatchObject({ code: "not_found" });
  expect(await ask("access.has", art, user)).toEqual({ ok: false });
  const fresh = await visit(user);
  expect(fresh.id).not.toBe(id);
  await staff.call("accounts.delete", { id: fresh.id });
  expect(await ask("accounts.get", { by: { userId: user.id } })).toEqual({ ok: null });
});

it("has no Pakshi sign-in pages and never signs a user into a preview", async () => {
  await openApp();
  for (const path of ["/pakshi/sign-in", "/pakshi/account", "/pakshi/sign-out"])
    expect((await onSite(path)).status).toBe(404);
  const request = new Request("https://runtime/call", {
    method: "POST",
    headers: { [appUserHeader]: encodeURIComponent(JSON.stringify(asha)) },
    body: JSON.stringify({
      actor: "visitor",
      call: "accounts.current",
      input: {},
      visitor: { session: "from-cookie", guest: null, preview: null, address: null },
      extension: null,
      run: null,
      pressedBy: null,
    }),
  });
  const preview = exports.default({ props: { door: "preview", release: 1 } });
  expect(await (await preview.fetch(request)).json()).toEqual({ ok: null });
  expect(await ask("accounts.get", { by: { userId: asha.id } })).toEqual({ ok: null });
});

it("shows staff who sent a form even after their address changes", async () => {
  await openApp();
  const sent = await onSite("/pakshi/forms/questions", {
    method: "POST",
    headers: {
      Accept: "application/json",
      [appUserHeader]: encodeURIComponent(JSON.stringify(asha)),
    },
    body: new URLSearchParams({ message: "Do I need a brush?", "pakshi.waited": "60000" }),
  });
  expect(await sent.json()).toMatchObject({ sent: true });
  const { id } = await visit({ ...asha, email: "new@home.example" });
  const staff = await openAsOwner();
  const { version } = await staff.call("accounts.open", { id });
  const copy = await staff.call("accounts.copy", { id, version });
  expect(copy.data).toMatchObject({
    person: { userId: asha.id, formerAddresses: [asha.email] },
    records: { questions: [{ fields: { message: "Do I need a brush?" } }] },
  });
  const messages = { ...listing, collection: "questions", show: "all" } as const;
  const sentByAsha = await staff.call("records.list", { ...messages, where: { accountId: id } });
  expect(sentByAsha.items).toMatchObject([
    { account: { id }, values: { message: "Do I need a brush?" } },
  ]);
  await ask("accounts.delete_user", { userId: asha.id });
  expect((await staff.call("records.list", messages)).items).toEqual([]);
});

it("finds the app’s user ID and new name together after a profile change", async () => {
  await openApp();
  const user = { ...asha, id: "user_École" };
  const { id } = await visit(user);
  await visit({ ...user, name: "Renée" });
  const staff = await openAsOwner();
  const match = await staff.call("accounts.list", { search: "USER_ecole RENEE", cursor: null });
  expect(match.items).toMatchObject([{ id, userId: user.id }]);
});

async function reply(email: string, message: string, sender?: AppUser) {
  const sent = await onSite("/pakshi/forms/replies", {
    method: "POST",
    headers: {
      Accept: "application/json",
      ...(sender && { [appUserHeader]: encodeURIComponent(JSON.stringify(sender)) }),
    },
    body: new URLSearchParams({ email, message, "pakshi.waited": "60000" }),
  });
  expect(await sent.json()).toMatchObject({ sent: true });
}

it("copies and erases guest replies only at addresses that still identify one app user", async () => {
  await openApp();
  const { id } = await visit(asha);
  const old = "old@home.example";
  const current = "current@home.example";
  await visit({ ...asha, email: old });
  await reply(old, "My earlier reply");
  await visit({ ...asha, email: current });
  await reply(current, "My latest reply");
  const ravi = { ...asha, id: "user_ravi", name: "Ravi" };
  await visit(ravi);
  await reply(asha.email, "New user’s guest reply");
  await reply(current, "Ravi signed in", ravi);
  const staff = await openAsOwner();
  const { version } = await staff.call("accounts.open", { id });
  const { data } = await staff.call("accounts.copy", { id, version });
  expect(data).toMatchObject({
    person: { formerAddresses: [old] },
    records: {
      replies: expect.arrayContaining([
        expect.objectContaining({
          fields: expect.objectContaining({ message: "My earlier reply" }),
        }),
        expect.objectContaining({
          fields: expect.objectContaining({ message: "My latest reply" }),
        }),
      ]),
    },
  });
  expect(data).toHaveProperty("records.replies.length", 2);
  await ask("accounts.delete_user", { userId: asha.id });
  const { items } = await staff.call("records.list", {
    ...listing,
    collection: "replies",
    show: "all",
  });
  expect(new Set(items.map(({ values }) => values.message))).toEqual(
    new Set(["New user’s guest reply", "Ravi signed in"]),
  );
});

it.each(["unverified", "shared", "no longer verified"])(
  "leaves anonymous replies alone when the address is %s",
  async (status) => {
    await openApp();
    if (status === "no longer verified") {
      await visit(asha);
      await visit({ ...asha, email: "another@school.example" });
    }
    const { id } = await visit({ ...asha, emailVerified: status === "shared" });
    if (status === "shared") await visit({ ...asha, id: "user_ravi" });
    await reply(asha.email, "Waiting for confirmation");
    const staff = await openAsOwner();
    const { version } = await staff.call("accounts.open", { id });
    const { data } = await staff.call("accounts.copy", { id, version });
    expect(data).not.toHaveProperty("records.replies");
    await ask("accounts.delete_user", { userId: asha.id });
    const { items } = await staff.call("records.list", {
      ...listing,
      collection: "replies",
      show: "all",
    });
    expect(items).toMatchObject([{ values: { message: "Waiting for confirmation" } }]);
  },
);

async function openClothingShop() {
  const shop = { deliverTo: ["GB"], fields: {} };
  await openSite(
    siteOf({
      pages: { signIn: "/enter" },
      accounts: { join: "app", signInWith: [], fields: {} },
      payments: { currencies: { GBP: "stripe" } },
      shop,
      collections: shopCollections(shop),
    }),
  );
  const staff = await openAsOwner();
  const product = { collection: "shop/products", id: "jumper" };
  const variant = { id: "small", options: [] };
  const { revision } = await staff.call("content.save_draft", {
    ...product,
    language: "en",
    values: { title: "Winter jumper", variants: [variant] },
    seo: null,
    revision: null,
  });
  await setPrices(staff, product.id, { [variant.id]: 1800 });
  await staff.call("content.publish", { ...product, languages: ["en"], revision });
  await staff.call("stock.count", {
    once: "first",
    changes: [{ product: product.id, variant: variant.id, revision: 0, from: 0, to: 5 }],
  });
  return { staff, variant };
}

it("quotes wholesale only while the signed-in customer belongs to the merchant's group", async () => {
  const { staff, variant } = await openClothingShop();
  const { id } = await visit(asha);
  const group = (await staff.call("groups.create", { name: "Wholesale" })).id;
  await staff.call("groups.join", { id, group });
  expect(await staff.call("pricing.groups", {})).toEqual([
    { id: group, name: "Wholesale", people: 1 },
  ]);
  const settings = {
    id: "trade",
    market: "default",
    name: "Trade",
    revision: 0,
    group,
    from: null,
    until: null,
    prices: [{ variant: variant.id, price: { $money: [1200, "GBP"] as const } }],
  };
  expect(await ask("pricing.save_list", settings, asha)).toMatchObject({
    refused: { code: "invalid" },
  });
  await staff.call("pricing.save_list", settings);
  const cart = (user: AppUser) =>
    ask(
      "shop.cart.add",
      {
        language: "en",
        variantId: variant.id,
        quantity: 1,
        note: null,
      },
      user,
    );
  expect(await cart(asha)).toMatchObject({ ok: { total: { $money: [1200, "GBP"] } } });
  expect(await cart({ ...asha, id: "ravi" })).toMatchObject({
    ok: { total: { $money: [1800, "GBP"] } },
  });
  await staff.call("groups.leave", { id, group });
  expect(await ask("shop.cart.get", { language: "en" }, asha)).toMatchObject({
    ok: { total: { $money: [1800, "GBP"] } },
  });
});

it("merges this browser's guest cart when a returning app user signs in", async () => {
  const { variant } = await openClothingShop();
  const user = { ...asha, email: null, emailVerified: false };
  const phone = { guest: "phone" };
  const cart = async (who: AppUser | typeof phone, quantity?: number) => {
    const call = quantity ? "shop.cart.add" : "shop.cart.get";
    const input = {
      language: "en",
      ...(quantity && { variantId: variant.id, quantity, note: null }),
    };
    return (await askAsSite(call, input, null, who)).json();
  };
  expect(await cart(user, 1)).toMatchObject({ ok: { count: 1 } });
  expect(await cart(phone, 2)).toMatchObject({ ok: { count: 2 } });
  expect(await cart({ ...user, ...phone })).toMatchObject({ ok: { count: 3 } });
  expect(await cart(phone)).toMatchObject({ ok: { count: 0 } });
  expect(await cart(user)).toMatchObject({ ok: { count: 3 } });
});

it("keeps userId as a custom field when Pakshi signs people in", async () => {
  await openSite(
    siteOf({
      accounts: {
        join: "anyone",
        signInWith: ["email"],
        fields: { userId: { kind: "number", optional: true } },
      },
    }),
  );
  const person = { email: "ravi@school.example", userId: 42 };
  const answer = await askAsSite("accounts.add", { person, invite: null }, null);
  expect(await answer.json()).toMatchObject({ ok: person });
});

it("prices a staff draft for its buyer and records who reserved and released the items", async () => {
  const { staff, variant } = await openClothingShop();
  const { id: accountId } = await visit(asha);
  const { id: group } = await staff.call("groups.create", { name: "Wholesale" });
  await staff.call("groups.join", { id: accountId, group });
  await staff.call("pricing.save_list", {
    id: "wholesale",
    market: "default",
    name: "Wholesale",
    revision: 0,
    group,
    from: null,
    until: null,
    prices: [{ variant: variant.id, price: { $money: [1200, "GBP"] } }],
  });
  await staff.call("shop.save_delivery", {
    id: "post",
    name: { en: "Standard" },
    help: {},
    goesTo: ["GB"],
    notTo: [],
    collects: false,
    price: { by: "order", price: { $money: [0, "GBP"] } },
    freeFrom: null,
    notFor: [],
    revision: 0,
  });
  await staff.call("ways_to_pay.save_cash", {
    isOn: true,
    fee: { $money: [0, "GBP"] },
    most: null,
    onlyWhole: false,
    deliveries: null,
  });
  const id = crypto.randomUUID();
  const input = {
    id,
    revision: 0,
    accountId,
    language: "en",
    market: "default",
    name: asha.name,
    email: asha.email,
    phone: null,
    address: {
      line1: "1 Mill Street",
      line2: "",
      city: "Leeds",
      region: "",
      postcode: "LS1 1AA",
      country: "GB",
    },
    items: [{ variant: variant.id, quantity: 2 }],
    code: null,
    delivery: "post",
    payBy: "cash",
    deposit: null,
  } as const;
  const stock = async () =>
    (await staff.call("stock.list", { show: "all", search: null, cursor: null })).items;
  const { revision, quote } = await staff.call("orders.save_draft", input);
  expect(await stock()).toMatchObject([{ variant: variant.id, held: 2, sellable: 3 }]);
  expect(quote.total).toEqual({ $money: [2400, "GBP"] });
  expect(await ask("orders.drafts", { search: asha.email, cursor: null })).toMatchObject({
    ok: { items: [{ id, revision, buyer: { name: asha.name, email: asha.email } }] },
  });
  await staff.call("groups.leave", { id: accountId, group });
  expect(await staff.call("orders.review_draft", { id, revision })).toMatchObject({
    changed: true,
    current: { total: { $money: [3600, "GBP"] } },
  });
  expect(await ask("orders.draft", { id }, asha)).toMatchObject({ refused: { code: "invalid" } });
  const updated = await staff.call("orders.save_draft", { ...input, revision });
  expect(await stock()).toMatchObject([{ variant: variant.id, held: 2, sellable: 3 }]);
  const ravi = await openAsColleague(staff, "Ravi", "manager");
  await ravi.call("orders.cancel_draft", { id, revision: updated.revision });
  expect(await stock()).toMatchObject([{ variant: variant.id, held: 0, sellable: 5 }]);
  const log = await staff.call("activity.list", {
    search: null,
    cursor: null,
    thing: { kind: "order", collection: null, id },
  });
  expect(log.items).toMatchObject([
    { operation: "orders.cancel_draft", by: { name: "Ravi" } },
    {
      operation: "orders.save_draft",
      by: { name: "Olga" },
      changes: expect.arrayContaining([
        expect.objectContaining({
          label: "Quoted total",
          before: { $money: [2400, "GBP"] },
          after: { $money: [3600, "GBP"] },
        }),
      ]),
    },
    { operation: "orders.save_draft", by: { name: "Olga" } },
  ]);
});
