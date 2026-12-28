import { LinkList } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { ask, type Answer } from "../api.ts";
import { useNow } from "../format/now.ts";
import { useWords } from "../i18n/words.ts";
import { useCan } from "../shell/me.ts";
import { useSite } from "../shell/site.ts";
import { useSigned } from "./amount.ts";
import { looksAgainAfter, standingOf } from "./data.ts";
import { StandingMark } from "./standing.tsx";
import { words } from "./words.ts";

const aMinute = 60_000;

interface Sold {
  /** Which part of the site sold it: an order of the shop has one invoice for all of its payments. */
  readonly source: "shop" | "payments";
  readonly sourceId: string;
  /** When something last happened to it. */
  readonly at: number;
}

/** The invoice of an order or a payment, and its credit notes. Each comes a moment after the money does. */
export function useInvoicesOf({ source, sourceId, at }: Sold) {
  const { invoices } = useSite();
  const can = useCan();
  const now = useNow();
  const { data = [] } = useQuery({
    ...ask("invoices.about", { source, sourceId }),
    enabled: invoices && can("payments.read"),
    refetchInterval: ({ state: { data: known = [] } }) => {
      const next = Math.min(
        now - at < aMinute ? 2_000 : Infinity,
        looksAgainAfter(known.map(standingOf)),
      );
      return Number.isFinite(next) && next;
    },
  });
  return data;
}

type Documents = Answer<"invoices.about">;

/** Each document with what it corrects, its amount, and whether the buyer can have it. */
export function InvoiceLinks({ invoices, label }: { invoices: Documents; label: string }) {
  const text = useWords(words);
  const signed = useSigned();
  return (
    <LinkList
      label={label}
      rows={invoices.map((one) => {
        const standing = standingOf(one);
        return {
          id: one.id,
          label: one.number,
          link: <Link to="/payments/invoices/$id" params={{ id: one.id }} />,
          detail: (
            <span className="flex flex-wrap gap-x-3">
              {text.relation(one.kind, one.corrects[0])}
              {standing !== "ready" && <StandingMark standing={standing} />}
            </span>
          ),
          end: signed(one, one.gross),
        };
      })}
    />
  );
}
