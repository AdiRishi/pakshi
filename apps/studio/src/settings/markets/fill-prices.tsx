import { decimalsOf, mustFit } from "@repo/definition/numbers";
import { nameOfThing } from "@repo/definition/values";
import { wireMoney } from "@repo/definition/wire";
import { Facts, FormDialog, Loaded, NumberField, RadioField, useForm, useFormat } from "@repo/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { useMarketName } from "../../shop/markets.ts";
import {
  mostPrices,
  saving,
  unpricedQuery,
  type Market,
  type PricedVariant,
} from "../../shop/pricing/data.ts";
import { converted, rounds, type Round } from "./converted.ts";
import { words } from "./words.ts";

interface FillPricesProps {
  market: Market;
  /** What the prices of the default market are in. */
  usual: string;
  onClose: () => void;
}

/** Gives every published variant without a price in this market one, from what it costs elsewhere. */
export function FillPrices(props: FillPricesProps) {
  const query = useQuery({ ...unpricedQuery(props.market.id), staleTime: 0 });
  return (
    <Loaded from={query}>
      {({ items, nextCursor }) => (
        <Filling
          {...props}
          hasMore={nextCursor !== null}
          variants={items.flatMap(({ usual, ...one }) => (usual ? [{ ...one, usual }] : []))}
        />
      )}
    </Loaded>
  );
}

type Priced = Omit<PricedVariant, "usual"> & {
  readonly usual: NonNullable<PricedVariant["usual"]>;
};

interface FillingProps extends FillPricesProps {
  variants: readonly Priced[];
  hasMore: boolean;
}

function Filling({ market, usual, variants, hasMore, onClose }: FillingProps) {
  const text = useWords(words);
  const client = useQueryClient();
  const { money, number } = useFormat();
  const marketName = useMarketName();
  const { currency } = market;
  const isSame = currency === usual;
  const hasDecimals = decimalsOf(currency) > 0;
  const priceOf = ({ usual: { $money } }: Priced, rate: number, round: Round) =>
    converted($money, rate, { currency, round });

  const form = useForm<{ rate: number | null; round: Round }>({
    saved: { rate: isSame ? 1 : null, round: isSame || !hasDecimals ? "exact" : "whole" },
    required: ["rate"],
    check: ({ rate, round }) => ({
      rate:
        rate === null
          ? undefined
          : rate <= 0
            ? text.aboveZero
            : variants.some((one) => priceOf(one, rate, round) === undefined)
              ? text.rateTooHigh
              : undefined,
    }),
    save: async ({ rate, round }) => {
      const changes = variants.map((one) => ({
        product: one.product,
        variant: one.variant,
        price: { from: null, to: wireMoney(mustFit(priceOf(one, rate ?? 0, round)), currency) },
      }));
      await saving(client, () => api.call("pricing.set_prices", { market: market.id, changes }));
    },
  });
  const { rate, round } = form.values;
  const examples =
    rate && rate > 0
      ? variants.slice(0, 3).flatMap((one) => {
          const price = priceOf(one, rate, round);
          return price === undefined ? [] : [{ ...one, price }];
        })
      : [];
  const count = number(variants.length);
  return (
    <FormDialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      form={form}
      title={text.fillTitle(marketName(market))}
      description={text.fillWhy(variants.length, count)}
      submit={text.fillDo(count)}
      done={text.fillDone}
    >
      {!isSame && (
        <NumberField
          label={text.fillRate(usual, currency)}
          hint={text.fillRateHint}
          decimals={6}
          {...form.field("rate")}
        />
      )}
      {hasDecimals && (
        <RadioField
          label={text.round}
          choices={rounds.map((value) => ({
            value,
            label: text.rounds[value](
              // 23.40 shows what each of them does.
              money(mustFit(converted([2340, "EUR"], 1, { currency, round: value })), currency),
            ),
          }))}
          {...form.field("round")}
          onChange={(next) => form.change("round", next ?? "exact")}
        />
      )}
      {examples.length > 0 && (
        <div className="grid gap-1.5">
          <p className="font-medium">{text.fillExamples}</p>
          <Facts
            items={examples.map((one) => [
              nameOfThing(one),
              `${money(...one.usual.$money)} → ${money(one.price, currency)}`,
            ])}
          />
        </div>
      )}
      {hasMore && <p className="text-muted-foreground">{text.fillFirst(number(mostPrices))}</p>}
    </FormDialog>
  );
}
