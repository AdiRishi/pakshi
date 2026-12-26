import type { Json } from "@repo/definition/wire";
import type { Visitor } from "@repo/module/runtime";

import type { StaffInput } from "../src/contract/staff.ts";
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
    (
      await shop.call(
        "shop.checkout",
        { language, returnTo: "/order", cameFrom: "/basket" },
        { visitor },
      )
    ).url;
  /** Types an address, and goes on with what the page has seen. */
  const fill = (url: string, seen: SeenPage, form: Form) =>
    send(url, { ...hiddenIn(seen.html), ...home, ...form });
  /** Presses the button on Pakshi's payment page, and names the page of the bank that it leads to. */
  const agree = async (url: string) => {
    const next = await send(url, hiddenIn((await get(url)).html));
    return {
      next,
      bank: /\/pakshi\/pretend\/([0-9a-f-]{36})/u.exec(next.html)?.[1] ?? null,
    };
  };
  const comeBack = async (url: string) => {
    const back = await get(`${new URL(url, "https://loom.example").pathname}/back`);
    await shop.settle();
    return back;
  };

  return {
    visitor,
    get,
    send,
    add,
    checkout,
    fill,
    agree,
    comeBack,
    cart: () => shop.call("shop.cart.get", { language }, { visitor }),
    set: (lineId: string, quantity: number) =>
      shop.call("shop.cart.set", { language, lineId, quantity }, { visitor }),
    useCode: (code: string) => shop.call("shop.cart.applyCode", { language, code }, { visitor }),
    order: (id: string) => shop.call("shop.orders.get", { id }, { visitor }),
    orders: () => shop.call("shop.orders.mine", {}, { visitor }),
    /** From the cart to the payment page, whose address it gives. */
    goToPay: async (form: Form) => {
      const url = await checkout();
      const next = await fill(url, await get(url), form);
      if (!next.location) throw new Error(`Nobody can pay: ${next.text}`);
      return next.location;
    },
    /** All the way to the page of the site for people who paid. It gives the ID of the order. */
    buy: async (form: Form) => {
      const url = await checkout();
      const next = await fill(url, await get(url), form);
      if (!next.location) throw new Error(`Nobody can pay: ${next.text}`);
      const { bank, next: seen } = await agree(next.location);
      if (bank === null) throw new Error(`There is no bank: ${seen.text}`);
      await shop.pay(bank);
      const back = await comeBack(next.location);
      return new URL(back.location ?? "", "https://loom.example").searchParams.get("order") ?? "";
    },
  };
}

type NewCode = StaffInput<"shop.save_code">;

interface Wanted {
  readonly title?: string;
  /** The price and the stock of each size. */
  readonly sizes: { readonly [size: string]: readonly [price: number, stock: number | null] };
  readonly more?: { readonly [field: string]: Json };
}

/** Publishes a product with sizes, and counts them. It gives the ID of each size. */
export async function addProduct(shop: Shop, { title = "Moor jumper", sizes, more = {} }: Wanted) {
  const names = Object.keys(sizes);
  const ids = Object.fromEntries(names.map((name) => [name, crypto.randomUUID()]));
  const values = (prices: Partial<Record<string, number>> = {}) => ({
    title,
    ...more,
    variants: names.map((name) => ({
      id: ids[name] ?? "",
      options: name ? [{ name: "Size", value: name }] : [],
      price: pounds(prices[name] ?? sizes[name]?.[0] ?? 0),
    })),
  });
  const { id, revision } = await shop.publishProduct({}, values());
  await shop.staff("shop.change_stock", {
    once: crypto.randomUUID(),
    changes: names.map((name) => ({
      product: id,
      variant: ids[name] ?? "",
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

/** Staff make a discount code. What isn't given has no limit. */
export const addCode = (
  shop: Shop,
  { code, takes, ...limits }: Pick<NewCode, "code" | "takes"> & Partial<NewCode>,
) =>
  shop.staff("shop.save_code", {
    code,
    takes,
    least: null,
    from: null,
    until: null,
    most: null,
    isNew: true,
    ...limits,
  });

/** Post to Britain and Ireland, and somebody can come for it. */
export async function addDeliveries(shop: Shop) {
  const way = {
    name: { "en-GB": "Royal Mail", fr: "Par la poste" },
    help: { "en-GB": "Two to three days." },
    countries: ["GB"],
    collects: false,
    price: pounds(395),
    freeFrom: pounds(10_000),
  };
  await shop.staff("shop.save_delivery", { id: "post", ...way });
  await shop.staff("shop.save_delivery", {
    ...way,
    id: "ireland",
    name: { "en-GB": "An Post" },
    countries: ["IE"],
    price: pounds(900),
    freeFrom: null,
  });
  await shop.staff("shop.save_delivery", {
    ...way,
    id: "collect",
    name: { "en-GB": "Collect it in Hebden" },
    countries: [],
    collects: true,
    price: pounds(0),
    freeFrom: null,
  });
}

export async function stockOf(shop: Shop, product: string) {
  const all = await shop.staff("shop.stock", { products: [product] });
  return (variant: string | undefined) => {
    const found = all.find((one) => one.variant === variant);
    return found && { stock: found.stock, held: found.held, toSend: found.toSend };
  };
}

export const aWhile = 41 * 60_000;
export { day };
