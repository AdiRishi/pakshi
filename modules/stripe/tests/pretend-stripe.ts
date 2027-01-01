import { createHmac } from "node:crypto";

import type { PretendCompany } from "@repo/payments/provider-cases";
import { now } from "@repo/payments/provider-cases";
import type { Json } from "effect/Schema";

export const key = "rk_test_right";
export const webhookSecret = "whsec_test";
export const account = "acct_1Walks";

interface Problem {
  readonly message: string;
  readonly code: string;
  readonly payment_intent: { readonly id: string };
}

type Form = ReadonlyMap<string, string>;
interface Item {
  readonly id: string;
  readonly created: number;
  readonly metadata: Record<string, string>;
}
interface Payment extends Item {
  status: string;
  readonly amount: number;
  amount_received: number;
  readonly currency: string;
  readonly customer: string | null;
  readonly payment_method: string;
  latest_charge: { created: number } | null;
  last_payment_error: { code: string; decline_code: string | null } | null;
}
interface Session extends Item {
  status: "open" | "complete" | "expired";
  readonly url: string;
  readonly amount_total: number | null;
  readonly currency: string;
  readonly form: Form;
  payment: Payment | null;
}
interface Refund extends Item {
  readonly payment_intent: string;
  readonly amount: number;
  readonly currency: string;
  status: string;
}

const seconds = now.getTime() / 1000;
const no = (status: number, type: string, more: Partial<Problem> = {}) =>
  Response.json({ error: { type, message: "No.", ...more } }, { status });
const metadataIn = (form: Form) =>
  Object.fromEntries(
    [...form].flatMap(([name, value]) => {
      const [, label] = /^metadata\[(\w+)\]$/u.exec(name) ?? [];
      return label === undefined ? [] : [[label, value]];
    }),
  );

/** The parts of https://docs.stripe.com/api that Pakshi uses. */
export class PretendStripe implements PretendCompany {
  readonly products: Item[] = [];
  readonly subscriptions: (Item & {
    customer: string | undefined;
    default_payment_method: string | undefined;
    status: string;
    form: Form;
  })[] = [];
  readonly invoices: {
    id: string;
    subscription: string;
    lines: { data: { id: string; [key: string]: Json }[]; has_more: boolean };
    [key: string]: Json;
  }[] = [];
  readonly invoicePayments: {
    id: string;
    invoice: string;
    status: string;
    [key: string]: Json;
  }[] = [];
  readonly sessions: Session[] = [];
  readonly intents: Payment[] = [];
  readonly refunds: Refund[] = [];
  refundStatus: "pending" | "succeeded" = "succeeded";
  readonly disputes: { id: string; [key: string]: Json }[] = [];
  pageSize = 100;
  loseSubscriptionReply = false;
  loseCancellationReply = false;
  loseVoidReply = false;
  beforeVoid: (() => void) | null = null;
  /** The address that each customer has now. */
  readonly emails = new Map<string, string>();
  readonly webhooks = new Map<
    string,
    { id: string; url: string; api_version: string; status: string; description: string | null }
  >();
  /** How the bank answers the next charge without the buyer. */
  declineCode: string | null = null;
  omitWebhookSecret = false;
  /** Stripe may forget the names of questions after a day. */
  readonly answered = new Map<string, { question: string; status: number; text: string }>();
  #number = 0;

  #item(kind: string, form: Form): Item {
    this.#number += 1;
    return { id: `${kind}_${this.#number}`, created: seconds, metadata: metadataIn(form) };
  }

  readonly answer = async (request: Request) => {
    if (request.headers.get("authorization") !== `Bearer ${key}`)
      return no(401, "invalid_request_error", { message: "Invalid API Key provided: wrong-key" });
    const url = new URL(request.url);
    const path = url.pathname.replace("/v1/", "");
    const text = await request.text();
    if (path.startsWith("webhook_endpoints"))
      return this.#webhook(request.method, path.split("/")[1], new URLSearchParams(text));
    if (request.method === "GET") return this.#read(path, url.searchParams);
    if (request.method === "DELETE" && path.startsWith("subscriptions/")) {
      const sub = this.subscriptions.find((one) => path === `subscriptions/${one.id}`);
      if (!sub || sub.status === "canceled") return no(404, "invalid_request_error");
      sub.status = "canceled";
      if (this.loseCancellationReply) throw new TypeError("Connection lost");
      return Response.json(sub);
    }
    const name = request.headers.get("idempotency-key");
    const earlier = name === null ? undefined : this.answered.get(name);
    if (earlier)
      return earlier.question === text
        ? new Response(earlier.text, { status: earlier.status })
        : no(400, "idempotency_error");
    const answer = this.#change(path, new Map(new URLSearchParams(text)));
    if (name !== null)
      this.answered.set(name, {
        question: text,
        status: answer.status,
        text: await answer.clone().text(),
      });
    if (path === "subscriptions" && this.loseSubscriptionReply)
      throw new TypeError("Connection lost");
    return answer;
  };

  /** https://docs.stripe.com/api/webhook_endpoints */
  #webhook(method: string, id: string | undefined, form: URLSearchParams) {
    const known = id === undefined ? undefined : this.webhooks.get(id);
    if (id !== undefined && !known)
      return no(404, "invalid_request_error", { code: "resource_missing" });
    if (method === "GET")
      return Response.json({ data: [...this.webhooks.values()], has_more: false });
    if (method === "DELETE") return Response.json({ deleted: this.webhooks.delete(id ?? "") });
    const webhook = {
      status: "enabled",
      description: form.get("description"),
      api_version: form.get("api_version") ?? "",
      ...(known ?? this.#item("we", new Map())),
      url: form.get("url") ?? "",
    };
    this.webhooks.set(webhook.id, webhook);
    return Response.json(
      known || this.omitWebhookSecret ? webhook : { ...webhook, secret: `whsec_${webhook.id}` },
    );
  }

  /** What each payout had in it, for the tests that write them. */
  readonly payouts: {
    readonly payout: {
      id: string;
      arrival_date: number;
      automatic: boolean;
      status: string;
      reconciliation_status: string;
      amount?: number;
      currency?: string;
    };
    readonly had: readonly { id: string; [key: string]: Json }[];
  }[] = [];

  #read(path: string, query: URLSearchParams) {
    const [kind, id, second] = path.split("/");
    const page = (items: readonly { id: string }[]) => {
      const start = items.findIndex((item) => item.id === query.get("starting_after")) + 1;
      const end = start + Math.min(this.pageSize, Number(query.get("limit") ?? 10));
      return Response.json({ data: items.slice(start, end), has_more: end < items.length });
    };
    if (kind === "subscriptions") {
      if (id) {
        const sub = this.subscriptions.find((one) => one.id === id);
        return sub ? Response.json(sub) : no(404, "invalid_request_error");
      }
      return page(
        this.subscriptions.filter(
          (one) =>
            one.customer === query.get("customer") &&
            (query.get("status") === "all" || one.status !== "canceled"),
        ),
      );
    }
    if (kind === "invoices") {
      if (id) {
        const invoice = this.invoices.find((one) => one.id === id);
        if (!invoice) return no(404, "invalid_request_error");
        return second === "lines" ? page(invoice.lines.data) : Response.json(invoice);
      }
      return page(
        this.invoices
          .filter(
            (one) =>
              one.subscription === query.get("subscription") &&
              (!query.has("status") || one["status"] === query.get("status")),
          )
          .map((invoice) => {
            const { data } = invoice.lines;
            return data.length <= this.pageSize
              ? invoice
              : { ...invoice, lines: { data: data.slice(0, this.pageSize), has_more: true } };
          }),
      );
    }
    if (kind === "invoice_payments")
      return page(
        this.invoicePayments.filter(
          (one) =>
            one.invoice === query.get("invoice") &&
            (!query.has("status") || one.status === query.get("status")),
        ),
      );
    if (kind === "payouts") {
      const first = Number(query.get("arrival_date[gte]"));
      return page(
        this.payouts
          .map(({ payout }) => payout)
          .filter(
            (payout) =>
              payout.arrival_date >= first &&
              (!query.has("status") || payout.status === query.get("status")),
          )
          .toReversed(),
      );
    }
    if (kind === "balance_transactions")
      return page(this.payouts.find(({ payout }) => payout.id === query.get("payout"))?.had ?? []);
    if (kind === "account") return Response.json({ id: account });
    if (kind === "checkout" && second !== undefined) {
      const session = this.sessions.find((one) => one.id === second);
      return session ? Response.json(this.#expanded(session)) : no(404, "invalid_request_error");
    }
    if (kind === "payment_methods") return Response.json({ id, type: "card", customer: "cus_1" });
    if (kind === "payment_intents" && id !== undefined) {
      const payment = this.intents.find((one) => one.id === id);
      return payment ? Response.json(payment) : no(404, "invalid_request_error");
    }
    const of = <T extends object>(items: readonly T[], name: "customer" | "payment_intent") =>
      items.filter(
        (item) =>
          !query.has(name) ||
          Object.entries(item).some((e) => e[0] === name && e[1] === query.get(name)),
      );
    const all =
      kind === "checkout"
        ? this.sessions.map((session) => ({
            ...session,
            customer_details: { email: session.form.get("customer_email") ?? null },
            form: undefined,
            payment: undefined,
            payment_intent: query.has("expand[]", "data.payment_intent")
              ? session.payment
              : (session.payment?.id ?? null),
          }))
        : kind === "payment_intents"
          ? of(this.intents, "customer")
          : kind === "refunds"
            ? of(this.refunds, "payment_intent")
            : of(this.disputes, "payment_intent");
    return page(all.toReversed());
  }

  #expanded(session: Session) {
    const { form: _, payment, ...rest } = session;
    const method = payment && {
      id: payment.payment_method,
      type: "card",
      customer: payment.customer,
      card: { brand: "visa", last4: "4242" },
    };
    return {
      ...rest,
      setup_intent:
        session.form.get("mode") === "setup" && session.status === "complete"
          ? {
              id: "seti_1",
              status: "succeeded",
              latest_attempt: { created: seconds },
              payment_method: {
                id: "pm_1",
                type: "card",
                customer: "cus_1",
                card: { brand: "visa", last4: "4242" },
              },
            }
          : null,
      payment_intent: payment && { ...payment, payment_method: method },
    };
  }

  #change(path: string, form: Form) {
    const [kind, id, action] = path.split("/");
    if (kind === "invoices" && action === "void") {
      this.beforeVoid?.();
      const invoice = this.invoices.find((one) => one.id === id);
      if (
        (invoice?.["status"] !== "open" && invoice?.["status"] !== "uncollectible") ||
        invoice["amount_paid"] !== 0
      )
        return no(400, "invalid_request_error");
      invoice["status"] = "void";
      if (this.loseVoidReply) throw new TypeError("Connection lost");
      return Response.json(invoice);
    }
    if (kind === "products") {
      const product = this.#item("prod", form);
      this.products.push(product);
      return Response.json(product);
    }
    if (kind === "subscriptions") {
      if (!this.products.some((one) => one.id === form.get("items[0][price_data][product]")))
        return no(400, "invalid_request_error");
      const sub = {
        ...this.#item("sub", form),
        customer: form.get("customer"),
        default_payment_method: form.get("default_payment_method"),
        status: "trialing",
        form,
      };
      this.subscriptions.push(sub);
      return Response.json(sub);
    }
    if (path === "checkout/sessions") {
      const lines = [...form].filter(([name]) => name.endsWith("[unit_amount]"));
      if (lines.some(([, amount]) => Number(amount) < 0)) return no(400, "invalid_request_error");
      const session: Session = {
        ...this.#item("cs", form),
        status: "open",
        url: `https://checkout.stripe.com/c/pay/${this.#number}`,
        amount_total:
          form.get("mode") === "setup"
            ? null
            : lines.reduce((sum, [name, amount]) => {
                const quantity = form.get(name.replace("[price_data][unit_amount]", "[quantity]"));
                return sum + Number(amount) * Number(quantity);
              }, 0),
        currency: form.get("currency") ?? form.get("line_items[0][price_data][currency]") ?? "",
        form,
        payment: null,
      };
      this.sessions.push(session);
      return Response.json(session);
    }
    if (kind === "checkout") {
      const session = this.sessions.find((one) => path.includes(`/${one.id}/`));
      if (session?.status !== "open") return no(400, "invalid_request_error");
      session.status = "expired";
      return Response.json(session);
    }
    if (kind === "payment_intents") {
      if (
        form.get("customer") !== "cus_1" ||
        form.get("payment_method") !== "pm_1" ||
        form.get("off_session") !== "true" ||
        form.get("confirm") !== "true"
      )
        return no(400, "invalid_request_error");
      const code = this.declineCode;
      const payment: Payment = {
        ...this.#item("pi", form),
        status: code ? "requires_payment_method" : "succeeded",
        amount: Number(form.get("amount")),
        amount_received: code ? 0 : Number(form.get("amount")),
        currency: form.get("currency") ?? "",
        customer: form.get("customer") ?? null,
        payment_method: form.get("payment_method") ?? "",
        latest_charge: { created: seconds },
        last_payment_error: code ? { code: "card_declined", decline_code: code } : null,
      };
      this.intents.push(payment);
      return code
        ? no(402, "card_error", { code: "card_declined", payment_intent: { id: payment.id } })
        : Response.json(payment);
    }
    if (kind === "refunds") {
      const payment = this.intents.find((one) => one.id === form.get("payment_intent"));
      const amount = Number(form.get("amount"));
      const returned = this.refunds
        .filter(
          ({ payment_intent, status }) =>
            payment_intent === payment?.id && status !== "failed" && status !== "canceled",
        )
        .reduce((total, one) => total + one.amount, 0);
      if (!payment || amount + returned > payment.amount_received)
        return no(400, "invalid_request_error");
      const refund: Refund = {
        ...this.#item("re", form),
        payment_intent: payment.id,
        amount,
        currency: payment.currency,
        status: this.refundStatus,
      };
      this.refunds.push(refund);
      return Response.json(refund);
    }
    if (kind === "customers") this.emails.set(id ?? "", form.get("email") ?? "");
    return Response.json({ id, action });
  }

  #session(checkout: string) {
    return this.sessions.find(({ metadata }) => metadata["pakshi_checkout"] === checkout);
  }

  readonly pay = (checkout: string) => {
    const session = this.#session(checkout);
    if (session?.status !== "open") return false;
    session.status = "complete";
    if (session.form.get("mode") === "setup") return true;
    const saved = session.form.get("payment_intent_data[setup_future_usage]") === "off_session";
    session.payment = {
      ...this.#item("pi", new Map()),
      status: "succeeded",
      amount: session.amount_total ?? 0,
      amount_received: session.amount_total ?? 0,
      currency: session.currency,
      customer: saved ? "cus_1" : null,
      payment_method: "pm_1",
      latest_charge: { created: seconds },
      last_payment_error: null,
    };
    this.intents.push(session.payment);
    return true;
  };

  readonly decline = (checkout: string) => {
    const session = this.#session(checkout);
    if (!session || !this.pay(checkout) || !session.payment) return false;
    session.status = "open";
    session.payment.status = "requires_payment_method";
    session.payment.amount_received = 0;
    session.payment.last_payment_error = {
      code: "card_declined",
      decline_code: "insufficient_funds",
    };
    return true;
  };

  /** A bank debit, which takes days. */
  readonly payLater = (checkout: string) => {
    const isPaid = this.pay(checkout);
    Object.assign(this.#session(checkout)?.payment ?? {}, {
      status: "processing",
      amount_received: 0,
    });
    return isPaid;
  };

  readonly payments = (id: string) =>
    this.sessions.filter(({ metadata }) => metadata["pakshi_checkout"] === id).length +
    this.intents.filter(({ metadata }) => metadata["pakshi_charge"] === id).length;
  readonly amountOf = (checkout: string) => String(this.#session(checkout)?.amount_total);

  readonly notice = async (checkout: string) => signed({ metadata: { pakshi_checkout: checkout } });
}

/** The thing that a notice is about. */
export interface Notified {
  readonly id?: string;
  readonly metadata?: Readonly<Record<string, string>>;
  readonly payment_intent?: string;
  readonly parent?: { subscription_details: { metadata: Record<string, string> } };
}

export async function signed(object: Notified, at = seconds) {
  const body = JSON.stringify({ object: "event", data: { object } });
  const signature = createHmac("sha256", webhookSecret).update(`${at}.${body}`).digest("hex");
  const headers = new Headers({
    "stripe-signature": `t=${at},v1=${"0".repeat(64)},v1=${signature}`,
  });
  return { headers, body };
}
