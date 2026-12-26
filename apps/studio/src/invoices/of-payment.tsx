import { TextLink } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { ask, type Answer } from "../api.ts";
import { useNow } from "../format/now.ts";
import type { Payment } from "../money/data.ts";
import { useSite } from "../shell/site.ts";

const aMinute = 60_000;

/** The invoice of a payment, and its credit notes. Each comes a moment after the money does. */
export function useInvoicesOf({ id, story }: Pick<Payment, "id" | "story">) {
  const { invoices } = useSite();
  const now = useNow();
  const { data = [] } = useQuery({
    ...ask("invoices.about", { source: "payments", sourceId: id }),
    enabled: invoices,
    refetchInterval: story.some(({ at }) => now - at < aMinute) ? 2_000 : false,
  });
  return data;
}

export const InvoiceLinks = ({ invoices }: { invoices: Answer<"invoices.about"> }) => (
  <span className="flex flex-wrap gap-x-4 gap-y-1">
    {invoices.map(({ id, number }) => (
      <TextLink key={id} link={<Link to="/payments/invoices/$id" params={{ id }} />}>
        {number}
      </TextLink>
    ))}
  </span>
);
