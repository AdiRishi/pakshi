/** A company that doesn't exist, with everything that a provider can do. */
import {
  definePaymentProvider,
  isSigned,
  type MoneyAnswer,
  type RefundAnswer,
} from "@pakshi/module";

/** A payment, as Kitepay describes it. For a charge of a saved card, "open" means that the bank wants the buyer. */
interface KitepayPayment {
  status: "open" | "pending" | "paid" | "declined" | "closed";
  reference: string;
  page: string;
  cents: number;
  currency: string;
  paidAt: string;
  reason: string | null;
  card: { token: string; lastDigits: string } | null;
}
interface KitepayRefund {
  /** The name that we gave it, or `null` if somebody made it at Kitepay. */
  id: string | null;
  number: string;
  kind: "refund" | "dispute";
  status: "pending" | "done" | "failed";
  cents: number;
  currency: string;
  doneAt: string;
  reason: string | null;
  /** Who got the money of a dispute, once the bank has decided. */
  winner: "merchant" | "buyer" | null;
}

interface Asked {
  readonly [name: string]: string | number | boolean | Date | null | undefined;
}
/** `null` if Kitepay doesn't have it. Any other error means that nobody knows, so it throws. */
async function read<Answer>(response: Response): Promise<Answer | null> {
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Kitepay answered ${response.status}.`);
  return response.json();
}

const found = async <Answer>(response: Response) => {
  const answer = await read<Answer>(response);
  if (!answer) throw new Error("Kitepay answered 404.");
  return answer;
};

function moneyOf(payment: KitepayPayment): MoneyAnswer {
  const { status, reference, cents, currency, paidAt, reason, card } = payment;
  switch (status) {
    case "pending":
      return { state: "processing" };
    case "paid":
      return {
        state: "paid",
        amount: { minorUnits: cents, currency },
        at: new Date(paidAt),
        reference,
        method: card && { reference: card.token, label: `Card ${card.lastDigits}` },
      };
    case "declined":
    case "closed":
      return { state: "failed", because: reason };
    default:
      throw new Error(`Kitepay says "${String(status)}", and this provider doesn't know that.`);
  }
}

function refundOf({ status, cents, currency, doneAt, reason }: KitepayRefund): RefundAnswer {
  switch (status) {
    case "pending":
      return { state: "processing" };
    case "done":
      return { state: "done", amount: { minorUnits: cents, currency }, at: new Date(doneAt) };
    case "failed":
      return { state: "failed", because: reason };
    default:
      throw new Error(`Kitepay says "${String(status)}", and this provider doesn't know that.`);
  }
}

export function kitepay(send: (request: Request) => Promise<Response>) {
  const call = (key: string, method: "GET" | "PUT" | "POST", path: string, body?: Asked) =>
    send(
      new Request(`https://api.kitepay.example/${path}`, {
        method,
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        ...(body && { body: JSON.stringify(body) }),
      }),
    );

  return definePaymentProvider({
    id: "kitepay",
    title: "Kitepay",
    currencies: ["MUR", "EUR"],
    secrets: {
      KITEPAY_MERCHANT: "Your merchant number. Kitepay shows it under Account.",
      KITEPAY_KEY: "The secret key. In Kitepay, open Developers, then Keys.",
      KITEPAY_NOTICES: "The secret for notices. In Kitepay, open Developers, then Notices.",
    },
    account: "KITEPAY_MERCHANT",
    testKeys: { secret: "KITEPAY_KEY", begins: "test_" },
    least: { MUR: 1000, EUR: 50 },

    async check({ KITEPAY_KEY }) {
      const response = await call(KITEPAY_KEY, "GET", "account");
      if (response.status === 401) return { refused: "Kitepay doesn't accept KITEPAY_KEY." };
      await found(response);
    },

    async open({ id, amount, lines, buyer, returnUrl, expiresAt, agreement }, { KITEPAY_KEY }) {
      const response = await call(KITEPAY_KEY, "PUT", `payments/${id}`, {
        cents: amount.minorUnits,
        currency: amount.currency,
        title: lines.map(({ title }) => title).join(", "),
        email: buyer.email,
        returnUrl,
        expiresAt,
        savesCard: agreement !== null,
      });
      if (response.status === 422) return { refused: await response.text() };
      const { page, reference } = await found<KitepayPayment>(response);
      return { url: page, reference };
    },
    async look({ id }, { KITEPAY_KEY }) {
      const payment = await read<KitepayPayment>(await call(KITEPAY_KEY, "GET", `payments/${id}`));
      return payment?.status === "open" ? { state: "open" } : payment && moneyOf(payment);
    },
    async close({ id }, { KITEPAY_KEY }) {
      const response = await call(KITEPAY_KEY, "POST", `payments/${id}/close`);
      if (response.status === 409) return { refused: "Somebody is paying." };
      await read(response);
    },

    renewals: {
      savesForNothing: true,
      async charge({ id, amount, method, description }, { KITEPAY_KEY }) {
        const response = await call(KITEPAY_KEY, "PUT", `charges/${id}`, {
          cents: amount.minorUnits,
          currency: amount.currency,
          cardToken: method.reference,
          title: description,
        });
        if (response.status === 422) return { refused: await response.text() };
        const charge = await found<KitepayPayment>(response);
        return charge.status === "open" ? { state: "needs_buyer" } : moneyOf(charge);
      },
      async look({ id }, { KITEPAY_KEY }) {
        const charge = await read<KitepayPayment>(await call(KITEPAY_KEY, "GET", `charges/${id}`));
        return charge?.status === "open" ? { state: "needs_buyer" } : charge && moneyOf(charge);
      },
    },

    refunds: {
      async make({ id, payment, amount }, { KITEPAY_KEY }) {
        const response = await call(KITEPAY_KEY, "PUT", `refunds/${id}`, {
          payment,
          cents: amount.minorUnits,
          currency: amount.currency,
        });
        if (response.status === 422) return { refused: await response.text() };
        return refundOf(await found<KitepayRefund>(response));
      },
      async look({ id }, { KITEPAY_KEY }) {
        const refund = await read<KitepayRefund>(await call(KITEPAY_KEY, "GET", `refunds/${id}`));
        return refund && refundOf(refund);
      },
    },

    notices: {
      async read({ headers, body }, { KITEPAY_NOTICES }) {
        const signature = headers.get("Kitepay-Signature") ?? "";
        if (!(await isSigned(KITEPAY_NOTICES, signature, body))) return { forged: true };
        // Without an `id` it is about something that somebody did at Kitepay, or a bank.
        const { id, reference } = JSON.parse(body);
        return id ? { id } : { reference };
      },
    },
    async takenBack(reference, { KITEPAY_KEY }) {
      const response = await call(KITEPAY_KEY, "GET", `refunds?payment=${reference}`);
      const all = await found<KitepayRefund[]>(response);
      return all
        .filter(({ status }) => status === "done")
        .map(({ id, number, kind, cents, currency, doneAt, winner }) => ({
          id: id ?? number,
          why: kind,
          amount: { minorUnits: cents, currency },
          at: new Date(doneAt),
          decided: winner && (winner === "merchant" ? "won" : "lost"),
        }));
    },
  });
}
