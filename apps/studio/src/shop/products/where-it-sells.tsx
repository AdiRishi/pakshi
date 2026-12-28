import { Button, Mark, Section, useFormat } from "@repo/ui";
import type { ReactNode } from "react";

import { useWords } from "../../i18n/words.ts";
import { useCan } from "../../shell/me.ts";
import { words } from "./availability-words.ts";
import { forBuyers, type Availability, type Market, type Shortage } from "./availability.ts";
import { StockLink } from "./stock-link.tsx";
import { useMarketName } from "./use-market-name.ts";

interface WhereItSellsProps {
  markets: readonly Market[];
  /** Those of the draft that are published too, in their order. */
  variants: readonly (Availability & { readonly label: string })[];
  /** The names of those that wait for the next publication. */
  added: readonly string[];
  canPrice: boolean;
  /** The market with prices that somebody typed and hasn't saved. No other one can open until then. */
  unsavedIn: string | undefined;
  onSetPrice: (market: string, variant: string) => void;
}

/** What buyers can do with a published product, and what somebody can do about the rest. */
export function WhereItSells({
  markets,
  variants,
  added,
  canPrice,
  unsavedIn,
  onSetPrice,
}: WhereItSellsProps) {
  const text = useWords(words);
  const { number } = useFormat();
  const canCount = useCan()("stock.edit");
  const marketName = useMarketName();
  const isOne = variants.length === 1;
  const isWaiting = ({ id }: Market) => unsavedIn !== undefined && unsavedIn !== id;
  const nameOf = ({ label }: { readonly label: string }) => label || text.whole;

  const mark = (among: readonly Market[]) => {
    const found = forBuyers(variants, among);
    if (found.kind !== "buyable") {
      const isSeen = variants.some(({ pricedIn }) => among.some(({ id }) => pricedIn.includes(id)));
      return <Mark tone="bad">{isSeen ? text.none : text.unseen}</Mark>;
    }
    const [count, of] = [number(found.variants), number(found.of)];
    if (found.variants < found.of) return <Mark tone="waiting">{text.some(count, of)}</Mark>;
    return <Mark tone="good">{isOne ? text.all : text.allVariants(of)}</Mark>;
  };

  const short = Map.groupBy(
    variants.filter(({ stock }) => stock.state !== "available"),
    ({ stock }) => stock.state,
  );
  const shortages = [...short].flatMap(([state, some]) =>
    state === "available" ? [] : [{ state, some }],
  );
  const unpriced = markets.flatMap((market) => {
    const some = variants.filter(({ pricedIn }) => !pricedIn.includes(market.id));
    const [first] = some;
    return first ? [{ market, some, first }] : [];
  });
  return (
    <Section title={text.title}>
      {markets.length === 1 ? (
        <p className="*:whitespace-normal">{mark(markets)}</p>
      ) : (
        <ul className="divide-border grid divide-y">
          {markets.map((market) => (
            <li
              key={market.id}
              className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-2 *:whitespace-normal first:pt-0"
            >
              <span className="font-medium">{marketName(market)}</span>
              {mark([market])}
            </li>
          ))}
        </ul>
      )}
      {(shortages.length > 0 || unpriced.length > 0 || added.length > 0) && (
        <ul className="grid gap-3">
          {shortages.map(({ state, some }) => (
            <Blocker key={state} why={text.why[state]} who={canCount ? undefined : text.askStock}>
              {some.map((one) => (
                <StockLine key={one.variant} one={one} state={state} name={one.label} />
              ))}
            </Blocker>
          ))}
          {unpriced.map(({ market, some, first }) => (
            <Blocker
              key={market.id}
              why={
                some.length === variants.length
                  ? text.allUnpriced(marketName(market))
                  : text.unpriced(marketName(market))
              }
              who={canPrice ? undefined : text.askPrice}
            >
              {some.length < variants.length && <li>{some.map(nameOf).join("; ")}</li>}
              {canPrice && (
                <li className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <Button
                    label={text.setPrice}
                    about={marketName(market)}
                    isDisabled={isWaiting(market)}
                    onAction={() => onSetPrice(market.id, first.variant)}
                  />
                  {isWaiting(market) && (
                    <span className="text-muted-foreground text-sm">{text.saveFirst}</span>
                  )}
                </li>
              )}
            </Blocker>
          ))}
          {added.length > 0 && (
            <Blocker why={text.waitsForPublish} who={undefined}>
              <li>{added.join("; ")}</li>
            </Blocker>
          )}
        </ul>
      )}
      {markets.length > 1 && <p className="text-muted-foreground text-sm">{text.delivery}</p>}
    </Section>
  );
}

interface BlockerProps {
  why: string;
  /** Who can change it, for somebody who can't. */
  who: string | undefined;
  children: ReactNode;
}

const Blocker = ({ why, who, children }: BlockerProps) => (
  <li className="grid gap-1.5">
    <p className="text-pretty">
      {why} {who}
    </p>
    <ul className="flex flex-wrap items-center gap-x-4 gap-y-2">{children}</ul>
  </li>
);

interface StockLineProps {
  one: Availability;
  state: Shortage;
  /** Empty for a product that comes in one kind. */
  name: string;
}

function StockLine({ one: { stock, variant }, state, name }: StockLineProps) {
  const text = useWords(words);
  const { number } = useFormat();
  const canCount = useCan()("stock.edit");
  const isKit = stock.item !== variant || stock.units > 1;
  return (
    <li>
      {canCount ? (
        <StockLink item={stock.item}>
          {name ? text.fixes(text.fix[state], name) : text.fix[state]}
        </StockLink>
      ) : (
        name
      )}
      {isKit && (
        <span className="text-muted-foreground block text-sm">
          {text.kit(stock.name ?? stock.item, number(stock.units))}
        </span>
      )}
    </li>
  );
}
