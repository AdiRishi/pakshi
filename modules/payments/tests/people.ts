import { createHmac } from "node:crypto";

import type { Json } from "@repo/definition/wire";
import type { Visitor } from "@repo/module/runtime";
import * as Predicate from "effect/Predicate";

import { money, type Sale, type TestSite } from "./site.ts";

const pageOf = async (response: Response) => {
  const html = response.headers.get("Content-Type")?.startsWith("text/html")
    ? await response.text()
    : "";
  return {
    status: response.status,
    /** What the browser keeps from now on, if this gave it a name. */
    guest: /pakshi-guest=([^;]+)/u.exec(response.headers.get("Set-Cookie") ?? "")?.[1] ?? null,
    /** Where a redirect leads, as a path if it is on the site. */
    location: response.headers.get("Location")?.replace("https://school.example", "") ?? null,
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
export async function inputsIn(html: string, selector: string) {
  const values: [string, string][] = [];
  await new HTMLRewriter()
    .on(selector, {
      element(input) {
        const name = input.getAttribute("name");
        if (name && !input.hasAttribute("disabled"))
          values.push([name, unescape(input.getAttribute("value") ?? "")]);
      },
    })
    .transform(new Response(html))
    .text();
  return values;
}

interface Paying {
  readonly page?: SeenPage;
  readonly answers?: { readonly [name: string]: string };
  /** The bank takes days, and can say no in the end. */
  readonly days?: number;
  readonly bounces?: boolean;
}

/** Starts a payment for this visitor, or for the business. */
export const startAs =
  (site: TestSite, visitor: Visitor | null, extension: string | null = null) =>
  ({ amount = 1000, currency = "GBP", email, ...sale }: Sale) =>
    site.call(
      "payments.start",
      {
        title: "A sale",
        amount: typeof amount === "number" ? money(amount, currency) : amount,
        returnTo: "/thanks",
        cameFrom: "/shop",
        buyer: { name: null, place: null, email: email ?? null },
        taxCode: null,
        times: null,
        metadata: {},
        creates: null,
        opens: null,
        until: null,
        every: null,
        first: null,
        for: null,
        once: null,
        ...sale,
      },
      { visitor, extension, actor: visitor ? "visitor" : "business" },
    );

/** Starts a payment as a handler does, for nobody who is there. */
export const business = (site: TestSite) => ({ start: startAs(site, null) });

/** Somebody with a browser. A name is an account, and without one they are a guest. */
export function browserOf(site: TestSite, account: string | null, guest: string | null = null) {
  const visitor: Visitor = { session: account, guest, address: "192.0.2.1", preview: null };
  const get = async (url: string) =>
    pageOf(await site.fetchPage(new Request(new URL(url, "https://school.example")), { visitor }));
  const send = async (url: string, answers: readonly (readonly [string, string])[]) => {
    const body = new FormData();
    for (const [name, value] of answers) body.append(name, value);
    const address = new URL(url, "https://school.example");
    const headers = { Origin: "https://school.example" };
    const request = new Request(address, { method: "POST", body, headers });
    return pageOf(await site.fetchPage(request, { visitor }));
  };

  /** For a record without an owner, the site's code finds it by a link and starts as the business. */
  const start = (sale: Sale) =>
    startAs(site, sale.for && !("horses" in sale.for) ? null : visitor)(sale);

  /** Presses the button of a payment's page as it was when they opened it. */
  const press = async (url: string, { html }: SeenPage, answers: Paying["answers"] = {}) => {
    const hidden = await inputsIn(html, 'input[type="hidden"]');
    return send(url, [...hidden, ...Object.entries(answers)]);
  };
  const agree = async (url: string, answers?: Paying["answers"]) =>
    press(url, await get(url), answers);
  /** The page of the bank that a page leads to, or `null`. */
  const checkoutIn = ({ html }: SeenPage) =>
    /\/pakshi\/pretend\/([0-9a-f-]{36})/u.exec(html)?.[1] ?? null;

  const payAt = async (url: string, { page, answers, ...how }: Paying = {}) => {
    const next = page ? await press(url, page, answers) : await agree(url, answers);
    const checkout = checkoutIn(next);
    if (checkout === null) {
      if (next.location?.endsWith("/back")) return get(next.location);
      throw new Error(`The page didn't lead to the bank: ${next.status} ${next.text}`);
    }
    await site.bank.pay(checkout, how);
    const back = await get(`${new URL(url).pathname}/back`);
    await site.settleDown();
    return back;
  };

  return {
    visitor,
    get,
    send,
    start,
    press,
    /** Opens the page of a payment and presses its button. */
    agree,
    checkoutIn,
    payAt,
    /** Starts a sale and pays it, all the way back to the site. */
    buy: async (sale: Sale, paying?: Paying) => {
      const { id, url } = await start(sale);
      await payAt(url, paying);
      return id;
    },
    payment: (id: string) => site.call("payments.get", { id }, { visitor }),
    /** A payment by its ID, or a record. */
    refund: (what: string | { readonly [collection: string]: string }) =>
      site.call(
        "payments.refund",
        {
          ...(Predicate.isString(what)
            ? { payment: what, record: null }
            : { payment: null, record: what }),
          amount: null,
          keep: null,
          once: null,
        },
        { visitor },
      ),
    plans: () => site.call("payments.subscriptions", { accountId: null }, { visitor }),
  };
}

export const sorted = (amounts: readonly number[]) => amounts.toSorted((one, other) => one - other);

/** The records of a collection, as the site reads them. */
export async function listOf(site: TestSite, collection: string) {
  const { items } = await site.data("data.list", {
    collection,
    language: null,
    include: [],
    withPrivate: false,
    where: {},
    orderBy: [],
    limit: 100,
    cursor: null,
  });
  // SAFETY: Every record has an ID.
  return items as readonly { readonly id: string; readonly [field: string]: Json }[];
}

export async function createRecord(
  site: TestSite,
  collection: string,
  values: { [name: string]: Json },
) {
  const id = crypto.randomUUID();
  await site.data("data.write", {
    changes: [{ change: "create", collection, id, values }],
  });
  return id;
}

/**
 * Compares both books. For every payment that the bank has, what it keeps after refunds must be what
 * Pakshi says that its payments hold, with what is still on its way back.
 */
export async function checkBooks(site: TestSite) {
  const kept = new Map<string, number>();
  for (const { reference, minorUnits } of await site.bank.payments())
    if (minorUnits > 0) kept.set(reference, minorUnits);
  for (const { payment, minorUnits, fails, decided } of await site.bank.refunds())
    if (!fails && decided !== "won") kept.set(payment, (kept.get(payment) ?? 0) - minorUnits);
  const rows = await site.rows(`SELECT a.reference,
      coalesce((SELECT sum(h.amount) FROM payments_holdings h
        WHERE h.source = a.payment_id AND p.paid_by = a.id), 0)
      + coalesce((SELECT sum(r.amount) FROM payments_refunds r
        WHERE r.attempt_id = a.id AND r.state <> 'done'), 0) AS amount
    FROM payments_attempts a JOIN payments p ON p.id = a.payment_id
    WHERE a.state = 'paid' AND a.amount > 0`);
  const ours = Object.fromEntries(rows.map((row) => [row["reference"], row["amount"]]));
  return { bank: Object.fromEntries(kept), ours };
}

/** Sends a notice as the pretend bank does, and says how Pakshi answered. */
export async function notify(
  site: TestSite,
  notice: { readonly id: string },
  { provider = "pretend", signedWith = "pretend" } = {},
) {
  const body = JSON.stringify(notice);
  const request = new Request(`https://school.example/pakshi/webhooks/${provider}`, {
    method: "POST",
    body,
    headers: { "pretend-signature": createHmac("sha256", signedWith).update(body).digest("hex") },
  });
  const visitor = { session: null, guest: null, address: "203.0.113.7", preview: null };
  return (await site.fetchPage(request, { visitor })).status;
}
