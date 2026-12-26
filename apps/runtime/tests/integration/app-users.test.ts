import { shopCollections } from "@repo/definition";
import { appUserHeader, type AppUser, type Json } from "@repo/definition/wire";
import { exports } from "cloudflare:workers";
import { expect, it } from "vitest";

import { askAsSite, onSite, openAsOwner, openSite, siteOf } from "../support/studio.ts";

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
  const messages = () =>
    staff.call("records.list", {
      collection: "questions",
      show: "all",
      search: null,
      where: { accountId: id },
      orderBy: [],
      limit: 10,
      cursor: null,
    });
  expect((await messages()).items).toMatchObject([
    { account: { id }, values: { message: "Do I need a brush?" } },
  ]);
  await ask("accounts.delete_user", { userId: asha.id });
  expect((await messages()).items).toEqual([]);
});

it("merges this browser's guest cart when a returning app user signs in", async () => {
  const shop = { deliverTo: ["GB"], fields: {} };
  await openSite(
    siteOf({
      pages: { signIn: "/enter" },
      accounts: { join: "app", signInWith: [], fields: {} },
      payments: { currencies: { GBP: "stripe" } },
      shop,
      collections: shopCollections(shop, "GBP"),
    }),
  );
  const staff = await openAsOwner();
  const product = { collection: "shop/products", id: "jumper" };
  const variant = { id: "small", options: [], price: { $money: [1800, "GBP"] } };
  const { revision } = await staff.call("content.save_draft", {
    ...product,
    language: "en",
    values: { title: "Winter jumper", variants: [variant] },
    seo: null,
    revision: null,
  });
  await staff.call("content.publish", { ...product, languages: ["en"], revision });
  await staff.call("stock.count", {
    once: "first",
    changes: [{ product: product.id, variant: variant.id, revision: 0, from: 0, to: 5 }],
  });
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
