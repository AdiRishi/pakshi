interface PaymentReference {
  readonly provider: string;
  readonly account: string;
  /** The provider's own name for the payment. */
  readonly reference: string | null;
}

export const paymentIdentity = ({ provider, account, reference }: PaymentReference) =>
  [provider, account, reference] as const;

const keyOf = (payment: PaymentReference) => JSON.stringify(paymentIdentity(payment));

/** A line of the bookkeeper's file. */
interface Line extends PaymentReference {
  readonly amount: number;
  readonly currency: string;
  /** The names that a refund or a dispute can have at the provider. Empty for a payment. */
  readonly refunds: readonly string[];
}
interface Item extends PaymentReference {
  readonly kind: "payment" | "back" | "other";
  readonly refund: string | null;
  readonly amount: number;
  readonly currency: string;
}

/**
 * Finds for each line what the provider paid out for it. A refund goes by its name. Not every provider
 * knows ours, so then it is one of the same payment with the same amount. Nothing is found twice, and
 * `others` are those that no line took.
 */
export function matchSettled<L extends Line, I extends Item>(
  lines: readonly L[],
  items: readonly I[],
) {
  const ofPayment = Map.groupBy(items, keyOf);
  const found = new Map<L, I>();
  const taken = new Set<I>();
  const findBy = (fits: (item: I, line: L) => boolean) => {
    for (const line of lines) {
      if (line.reference === null || found.has(line)) continue;
      const item = ofPayment
        .get(keyOf(line))
        ?.find((one) => !taken.has(one) && isSameKind(one, line) && fits(one, line));
      if (!item) continue;
      found.set(line, item);
      taken.add(item);
    }
  };
  findBy(({ kind, refund }, { refunds }) =>
    kind === "payment" ? true : refund !== null && refunds.includes(refund),
  );
  findBy(({ amount, currency }, line) => amount === line.amount && currency === line.currency);
  return {
    lines: lines.map((line) => ({ line, item: found.get(line) ?? null })),
    others: items.filter((item) => !taken.has(item)),
  };
}

const isSameKind = ({ kind, amount }: Item, { refunds, amount: asked }: Line) =>
  refunds.length ? kind === "back" && amount < 0 === asked < 0 : kind === "payment";
