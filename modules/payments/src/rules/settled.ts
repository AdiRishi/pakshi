/** A line of the bookkeeper's file. */
interface Line {
  readonly amount: number;
  readonly currency: string;
  /** The provider's own name for the payment. */
  readonly reference: string | null;
  /** The names that a refund or a dispute can have at the provider. Empty for a payment. */
  readonly refunds: readonly string[];
}
interface Item {
  readonly kind: "payment" | "back" | "other";
  readonly payment: string | null;
  readonly refund: string | null;
  readonly amount: number;
  readonly currency: string;
}

/**
 * Finds for each line what the provider paid out for it. A refund goes by its name. Not every provider
 * knows ours, so then it is one of the same payment with the same amount. Nothing is found twice.
 */
export function matchSettled<L extends Line, I extends Item>(
  lines: readonly L[],
  items: readonly I[],
) {
  const left = new Set(items);
  const ofPayment = Map.groupBy(items, ({ payment }) => payment);
  const find = ({ amount, currency, reference, refunds }: L) => {
    if (reference === null) return null;
    const own = (ofPayment.get(reference) ?? []).filter((item) => left.has(item));
    if (!refunds.length) return own.find(({ kind }) => kind === "payment") ?? null;
    const back = own.filter((item) => item.kind === "back" && item.amount < 0 === amount < 0);
    return (
      back.find(({ refund }) => refund !== null && refunds.includes(refund)) ??
      back.find((item) => item.amount === amount && item.currency === currency) ??
      null
    );
  };
  return lines.map((line) => {
    const item = find(line);
    if (item) left.delete(item);
    return { line, item };
  });
}
