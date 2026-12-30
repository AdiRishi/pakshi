import { createHmac } from "node:crypto";

import type { PretendCompany } from "@pakshi/module/testing";

interface Kept {
  id: string | null;
  kind: string;
  status: string;
  cents: number;
  currency: string;
  payment?: string;
  savesCard?: boolean;
  number: string;
  reference: string;
  page: string;
  reason: string | null;
  card: { token: string; lastDigits: string } | null;
  winner: null;
  paidAt: string;
  doneAt: string;
}

export class PretendKitepay implements PretendCompany {
  readonly #all = new Map<string, Kept>();
  readonly #now: () => number;
  constructor(now: () => number = Date.now) {
    this.#now = now;
  }
  offline = false;
  refusesOpen = false;
  refusesClose = false;
  /** What the bank says to the next charge. */
  charges = "paid";
  refundStatus: "pending" | "done" = "done";

  answer = async (request: Request) => {
    if (this.offline) throw new Error("The network is down, and the key was test_right.");
    if (request.headers.get("Authorization") !== "Bearer test_right")
      return new Response("Who are you?", { status: 401 });
    const { pathname, searchParams } = new URL(request.url);
    const [, path = "", id = "", action] = pathname.split("/");
    if (this.refusesOpen && request.method === "PUT" && path === "payments")
      return new Response("Duplicate", { status: 422 });
    if (this.refusesClose && action === "close") return new Response("No", { status: 500 });
    if (path === "account") return Response.json({});
    if (path === "refunds" && !id)
      return Response.json(
        this.refunds.filter(({ payment }) => payment === searchParams.get("payment")),
      );
    if (request.method === "PUT" && !this.#all.has(id)) {
      const asked = await request.json<Pick<Kept, "cents" | "currency" | "payment">>();
      const of = [...this.#all.values()].find(({ reference }) => reference === asked.payment);
      if (path === "refunds" && !of) return new Response("No such payment", { status: 422 });
      const status =
        { payments: "open", charges: this.charges, refunds: this.refundStatus }[path] ?? "";
      const now = new Date(this.#now()).toISOString();
      this.#all.set(id, {
        id,
        number: `no-${this.#all.size}`,
        reference: `kite-${id}`,
        kind: path === "refunds" ? "refund" : path,
        page: `https://pay.kitepay.example/${id}`,
        reason: status === "declined" ? "The card has no money." : null,
        card: null,
        winner: null,
        paidAt: now,
        doneAt: now,
        ...asked,
        status,
      });
    }
    const kept = this.#all.get(id);
    if (!kept) return new Response("No such thing", { status: 404 });
    if (path === "refunds" && request.method === "GET" && kept.status === "pending") {
      const pending = Response.json(kept);
      kept.status = "done";
      return pending;
    }
    if (action === "close" && kept.status !== "open") return new Response("", { status: 409 });
    if (action === "close") kept.status = "closed";
    return Response.json(kept);
  };

  #end = (checkout: string, status: string, cents?: number) => {
    const payment = this.#all.get(checkout);
    if (payment?.status !== "open") return false;
    payment.status = status;
    payment.paidAt = new Date(this.#now()).toISOString();
    if (cents !== undefined) payment.cents = cents;
    if (payment.savesCard) payment.card = { token: "card-1", lastDigits: "4242" };
    return true;
  };
  pay = (checkout: string, cents?: number) => this.#end(checkout, "paid", cents);
  payLater = (checkout: string) => this.#end(checkout, "pending");
  decline = (checkout: string) => this.#end(checkout, "declined");
  payments = (id: string) => (this.#all.has(id) ? 1 : 0);
  amountOf = (checkout: string) => String(this.#all.get(checkout)?.cents);
  notice = async (id: string) => this.say({ id });
  /** Signs a message as Kitepay does. */
  say = async (message: { id: string } | { reference: string }) => {
    const body = JSON.stringify(message);
    const signature = createHmac("sha256", "right-notices").update(body).digest("hex");
    return { headers: new Headers({ "Kitepay-Signature": signature }), body };
  };
  get paid() {
    return [...this.#all.values()].filter(({ status }) => status === "paid");
  }
  get renewals() {
    return [...this.#all.values()].filter(({ kind }) => kind === "charges");
  }
  get refunds() {
    return [...this.#all.values()].filter(({ kind }) => kind === "refund" || kind === "dispute");
  }
}
