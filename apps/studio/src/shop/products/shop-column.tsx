import { variantLabel } from "@repo/definition/values";
import { Mark, useFormat, type Column } from "@repo/ui";

import { useWords } from "../../i18n/words.ts";
import { useCan } from "../../shell/me.ts";
import { useMarketName } from "../markets.ts";
import { words } from "./availability-words.ts";
import { forBuyers, useAvailability } from "./availability.ts";
import { StockLink } from "./stock-link.tsx";

/** Whether buyers can get each product in a list, in one market or in any, and else what stops them. */
export function useShopColumn<Row extends { readonly id: string; readonly title: string }>(
  rows: readonly Row[],
  chosen: string | undefined,
): readonly Column<Row>[] {
  const text = useWords(words);
  const { number } = useFormat();
  const marketName = useMarketName();
  const canCount = useCan()("stock.edit");
  const { markets, variants, isKnown, error } = useAvailability(rows.map(({ id }) => id));
  const market = markets.find(({ id }) => id === chosen);
  const byProduct = Map.groupBy(variants, ({ product }) => product);
  const cell = ({ id, title }: Row) => {
    if (!isKnown) return error ? text.unknown : "";
    const own = byProduct.get(id) ?? [];
    const here = market ? [market] : markets;
    const found = forBuyers(own, here);
    if (found.kind === "unpublished")
      return <span className="text-muted-foreground">{text.unpublished}</span>;
    const missing =
      market && own.filter((one) => one.isPublished && !one.pricedIn.includes(market.id));
    const detail = missing &&
      missing.length > 0 &&
      !(found.kind === "blocked" && found.isUnpriced) && (
        <span className="text-sm wrap-anywhere">
          {missing.length > 3 || missing.some(({ options }) => !Object.keys(options).length)
            ? text.missingPrices(missing.length, number(missing.length))
            : text.noPriceFor(missing.map(({ options }) => variantLabel(options)).join("; "))}
        </span>
      );
    if (found.kind === "blocked") {
      const { by, isUnpriced, item } = found;
      const says = [
        text.reasons[by],
        ...(isUnpriced && by !== "unpriced" ? [text.notIn(here.map(marketName))] : []),
      ].join(", ");
      return (
        <span className="grid min-w-48 justify-items-start gap-0.5 *:whitespace-normal">
          <Mark tone={by === "held" && !isUnpriced ? "waiting" : "bad"}>{says}</Mark>
          {detail}
          {item !== null && canCount && by !== "unpriced" && by !== "several" && (
            <span className="relative z-1 text-sm">
              <StockLink item={item}>
                {text.fix[by]}
                <span className="sr-only">, {title}</span>
              </StockLink>
            </span>
          )}
        </span>
      );
    }
    const says = [
      found.variants < found.of
        ? text.someOnSale(number(found.variants), number(found.of))
        : text.onSale,
      ...(found.unpriced.length ? [text.notIn(found.unpriced.map(marketName))] : []),
    ].join(", ");
    return (
      <span className="grid min-w-48 justify-items-start gap-0.5 *:whitespace-normal">
        <Mark tone={found.variants < found.of ? "waiting" : "good"}>{says}</Mark>
        {detail}
      </span>
    );
  };
  return [
    {
      name: "shop",
      label: market && markets.length > 1 ? text.marketColumn(marketName(market)) : text.column,
      onPhone: "below",
      cell,
    },
  ];
}
