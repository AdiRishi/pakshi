import type { Json } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import type { Visitor } from "@repo/module/runtime";

import type { pricing } from "../src/contract/pricing.ts";
import type { DeliveryInput } from "../src/contract/staff/deliveries.ts";
import { day, pounds, type Shop } from "./site.ts";

const pageOf = async (response: Response) => {
  const html = response.headers.get("Content-Type")?.startsWith("text/html")
    ? await response.text()
    : "";
  return {
    status: response.status,
    /** Where a redirect leads, as a path if it is on the site. */
    location: response.headers.get("Location")?.replace("https://loom.example", "") ?? null,
    html,
    /** What somebody reads there. */
    text: html
      .replaceAll(/<(style|script|title)[^>]*>.*?<\/\1>/gsu, "")
      .replaceAll(/<[^>]+>/gu, " ")
      .replaceAll("&quot;", '"')
      .replaceAll("&#39;", "'")
      .replaceAll(/\s+/gu, " ")
      .trim(),
  };
};
export type SeenPage = Awaited<ReturnType<typeof pageOf>>;

const unescape = (text: string) =>
  text.replaceAll("&quot;", '"').replaceAll("&#39;", "'").replaceAll("&amp;", "&");
const hiddenIn = (html: string) =>
  Object.fromEntries(
    [...html.matchAll(/<input type="hidden"[^>]* name="([^"]*)" value="([^"]*)"/gu)].map(
      ([, name = "", value = ""]) => [name, unescape(value)],
    ),
  );

const home = {
  email: "asha@home.example",
  name: "Asha Verma",
  line1: "1 Mill Street",
  city: "Leeds",
  // As people type it. The order has it as the post writes it.
  postcode: "ls11aa",
  country: "GB",
};
type Form = { readonly [name: string]: string };

/**
 * Somebody with a browser. With an account they are signed in. `language` is what the site asks for,
 * and `reads` what the browser does.
 */
export function browserOf(
  shop: Shop,
  guest: string,
  account: string | null = null,
  language: string | null = null,
  reads = "en",
) {
  const visitor: Visitor = { session: account, guest, address: "192.0.2.1", preview: null };
  const get = async (url: string) => {
    const headers = { "Accept-Language": reads };
    const address = new URL(url, "https://loom.example");
    return pageOf(await shop.fetchPage(new Request(address, { headers }), { visitor }));
  };
  const send = async (url: string, form: Form) => {
    const body = new FormData();
    for (const [name, value] of Object.entries(form)) body.append(name, value);
    const address = new URL(url, "https://loom.example");
    const headers = { Origin: "https://loom.example", "Accept-Language": reads };
    return pageOf(
      await shop.fetchPage(new Request(address, { method: "POST", body, headers }), { visitor }),
    );
  };

  const add = (variantId: string, quantity = 1, note: string | null = null) =>
    shop.call("shop.cart.add", { language, variantId, quantity, note }, { visitor });
  const checkout = async () =>
    (await shop.call("shop.checkout", { language, cameFrom: "/basket" }, { visitor })).url;
  /** Types an address, and goes on with what the page has seen. */
  const fill = (url: string, seen: SeenPage, form: Form) =>
    send(url, { ...hiddenIn(seen.html), ...home, ...form });
  const bankOn = ({ html }: SeenPage) =>
    /\/pakshi\/pretend\/([0-9a-f-]{36})/u.exec(html)?.[1] ?? null;
  /** Presses the button on the page of a payment by link, and names the page of the bank behind it. */
  const agree = async (url: string) => {
    const next = await send(url, hiddenIn((await get(url)).html));
    return { next, bank: bankOn(next) };
  };
  /** Chooses a delivery on the page, whose script then writes into the form what the buyer sees. */
  const choose = ({ html }: SeenPage, form: Form) => ({
    ...form,
    seen:
      new RegExp(
        `value="${form["delivery"]}"[^>]* data-${form["payBy"] === "cash" ? "cash-" : ""}seen="(\\w+)"`,
        "u",
      ).exec(html)?.[1] ?? "",
  });
  /**
   * Presses the button of the checkout, and goes on to the bank. There is none for an order that costs
   * nothing. `url` is where they come back from it.
   */
  const pressPay = async (url: string, seen: SeenPage, form: Form) => {
    const { location, text } = await fill(url, seen, form);
    if (location === null) throw new Error(`Nobody can pay: ${text}`);
    const payment = location.replace(/\/(?:go|back)$/u, "");
    return { url: payment, bank: location.endsWith("/go") ? bankOn(await get(location)) : null };
  };
  const comeBack = async (url: string) => {
    const back = await get(`${new URL(url, "https://loom.example").pathname}/back`);
    await shop.settle();
    return back;
  };

  const openOrder = (url: string) => {
    const link = new URL(url, "https://loom.example").pathname.split("/pakshi/order/")[1] ?? "";
    return shop.call("shop.orders.get", { link }, { visitor });
  };

  const orderAt = async ({ location }: SeenPage) => {
    const order = location && (await openOrder(location));
    if (!order) throw new Error(`The redirect did not open an order: ${location}`);
    return order.id;
  };

  return {
    visitor,
    bankOn,
    openOrder,
    orderAt,
    get,
    send,
    add,
    checkout,
    fill,
    pressPay,
    agree,
    comeBack,
    cart: () => shop.call("shop.cart.get", { language }, { visitor }),
    set: (lineId: string, quantity: number) =>
      shop.call("shop.cart.set", { language, lineId, quantity }, { visitor }),
    useCode: (code: string) => shop.call("shop.cart.applyCode", { language, code }, { visitor }),
    /** Opens the link that the emails have. */
    order: async (id: string) => {
      const order = await shop.staff("orders.one", { id });
      return order && openOrder(order.url);
    },
    orders: () => shop.call("shop.orders.mine", {}, { visitor }),
    /** From the cart to the page of the bank. `url` is where they come back from it. */
    goToPay: async (form: Form) => {
      const url = await checkout();
      const page = await get(url);
      return pressPay(url, page, choose(page, form));
    },
    /** Orders with cash on delivery. It gives the ID of the order, or fails with what the page says. */
    orderWithCash: async (form: Form = { delivery: "post" }) => {
      const url = await checkout();
      const page = await get(url);
      const next = await fill(url, page, choose(page, { ...form, payBy: "cash" }));
      if (next.location === null) throw new Error(`Nobody can order: ${next.text}`);
      await shop.settle();
      return orderAt(next);
    },
    /** All the way to the page of the site for people who paid. It gives the ID of the order. */
    buy: async (form: Form) => {
      const url = await checkout();
      const page = await get(url);
      const paying = await pressPay(url, page, choose(page, form));
      if (paying.bank !== null) await shop.pay(paying.bank);
      const back = await comeBack(paying.url);
      return orderAt(back);
    },
  };
}

/** The only checkout in the unpaid queue that has reached the bank but has no order number. */
export async function startedOrder(shop: Shop) {
  const { items } = await shop.staff("orders.list", { show: "unpaid", search: null, cursor: null });
  const [started, other] = items.filter(({ status }) => status === "started");
  if (!started || other) throw new Error("Expected one started checkout.");
  const { id, payment } = await shop.staff("orders.get", { order: started.id });
  if (!payment) throw new Error("The checkout has no payment.");
  return { id, payment };
}

type NewCode = InputOf<typeof pricing, "save_promotion">;

interface Wanted {
  readonly title?: string;
  /** The price and the stock of each size. */
  readonly sizes: { readonly [size: string]: readonly [price: number, stock: number | null] };
  /** What each size weighs. */
  readonly grams?: number;
  readonly more?: { readonly [field: string]: Json };
}

/** Publishes a product with sizes, and counts them. It gives the ID of each size. */
export async function addProduct(
  shop: Shop,
  { title = "Moor jumper", sizes, grams, more = {} }: Wanted,
) {
  const names = Object.keys(sizes);
  const ids = Object.fromEntries(names.map((name) => [name, crypto.randomUUID()]));
  const values = (prices: Partial<Record<string, number>> = {}) => ({
    title,
    ...more,
    variants: names.map((name) => ({
      id: ids[name] ?? "",
      options: name ? [{ name: "Size", value: name }] : [],
      price: pounds(prices[name] ?? sizes[name]?.[0] ?? 0),
      ...(grams !== undefined && { grams }),
    })),
  });
  const { id, revision } = await shop.publishProduct({}, values());
  await shop.staff("stock.count", {
    once: crypto.randomUUID(),
    changes: names.map((name) => ({
      product: id,
      variant: ids[name] ?? "",
      revision: 0,
      from: 0,
      to: sizes[name]?.[1] ?? null,
    })),
  });
  let latest = revision;
  return {
    id,
    ids,
    /** Staff publish the product again with these prices. */
    changePrices: async (prices: { readonly [size: string]: number }) => {
      ({ revision: latest } = await shop.publishProduct({ id, revision: latest }, values(prices)));
    },
  };
}

/** Staff make a promotion for the default market. What isn't given has no limit. */
export async function addCode(
  shop: Shop,
  { code, takes, ...limits }: Pick<NewCode, "code" | "takes"> & Partial<NewCode>,
) {
  const promotion = {
    id: crypto.randomUUID(),
    market: "default",
    code,
    takes,
    group: null,
    combineWithLists: false,
    least: null,
    from: null,
    until: null,
    most: null,
    ...limits,
  };
  await shop.staff("pricing.save_promotion", { ...promotion, revision: 0 });
  return { ...promotion, revision: 1 };
}

/** Post to Britain and Ireland, and somebody can come for it. */
export async function addDeliveries(shop: Shop) {
  const way = {
    name: { "en-GB": "Royal Mail", fr: "Par la poste" },
    help: { "en-GB": "Two to three days." },
    goesTo: ["GB"],
    notTo: [],
    collects: false,
    notFor: [],
    price: { by: "order", price: pounds(395) } as const,
    freeFrom: pounds(10_000),
  };
  await setDelivery(shop, { id: "post", ...way });
  await setDelivery(shop, {
    ...way,
    id: "ireland",
    name: { "en-GB": "An Post" },
    goesTo: ["IE"],
    price: { by: "order", price: pounds(900) } as const,
    freeFrom: null,
  });
  await setDelivery(shop, {
    ...way,
    id: "collect",
    name: { "en-GB": "Collect it in Hebden" },
    goesTo: [],
    collects: true,
    price: { by: "order", price: pounds(0) } as const,
    freeFrom: null,
  });
}

export async function stockOf(shop: Shop, product: string) {
  const all = await shop.staff("stock.of", { products: [product] });
  return (variant: string | undefined) => {
    const found = all.find((one) => one.variant === variant);
    return found && { stock: found.free, held: found.held, toSend: found.promised };
  };
}

export const aWhile = 41 * 60_000;
export { day };

/** Staff switch cash on delivery on. */
export const allowCash = (
  shop: Shop,
  { fee = 0, most = null }: { readonly fee?: number; readonly most?: number | null } = {},
) =>
  shop.staff("ways_to_pay.save_cash", {
    isOn: true,
    fee: pounds(fee),
    most: most === null ? null : pounds(most),
    onlyWhole: true,
    deliveries: null,
  });

type Unseen<Name extends "save_delivery" | "save_zone"> = Omit<DeliveryInput<Name>, "revision">;

/** Staff look at the method as it is now, and save it. */
export async function setDelivery(shop: Shop, method: Unseen<"save_delivery">) {
  const { id, market } = method;
  const all = await shop.staff("shop.deliveries", market === undefined ? {} : { market });
  const revision = all.find((one) => one.id === id)?.revision ?? 0;
  return shop.staff("shop.save_delivery", { ...method, revision });
}

/** Staff look at the zone as it is now, and save it. */
export async function setZone(shop: Shop, zone: Unseen<"save_zone">) {
  const known = (await shop.staff("shop.zones", {})).find(({ id }) => id === zone.id);
  return shop.staff("shop.save_zone", { ...zone, revision: known?.revision ?? 0 });
}
