import { decimalsOf, nameOfThing } from "@repo/definition/values";
import { wireMoney } from "@repo/definition/wire";
import { Facts, FormDialog, Loaded, NumberField, RadioField, useForm, useFormat } from "@repo/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import {
  mostPrices,
  saving,
  unpricedQuery,
  type Market,
  type PricedVariant,
} from "../../shop/pricing/data.ts";
import { useMarketName } from "../../shop/pricing/use-market-name.ts";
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
  const [from, to] = [decimalsOf(usual), decimalsOf(currency)];
  const priceOf = ({ usual: { $money } }: Priced, rate: number, round: Round) =>
    converted($money[0], rate, { from, to, round });

  const form = useForm<{ rate: number | null; round: Round }>({
    saved: { rate: isSame ? 1 : null, round: isSame || to === 0 ? "exact" : "whole" },
    required: ["rate"],
    check: ({ rate }) => ({ rate: rate !== null && rate <= 0 ? text.aboveZero : undefined }),
    save: async ({ rate, round }) => {
      const changes = variants.map((one) => ({
        product: one.product,
        variant: one.variant,
        price: { from: null, to: wireMoney(priceOf(one, rate ?? 0, round), currency) },
      }));
      await saving(client, () => api.call("pricing.set_prices", { market: market.id, changes }));
    },
  });
  const { rate, round } = form.values;
  const examples = rate && rate > 0 ? variants.slice(0, 3) : [];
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
      {to > 0 && (
        <RadioField
          label={text.round}
          choices={rounds.map((value) => ({
            value,
            label: text.rounds[value](
              money(
                converted(2340, 1, { from: 2, to: 2, round: value }) * 10 ** (to - 2),
                currency,
              ),
            ),
          }))}
          {...form.field("round")}
          onChange={(next) => form.change("round", next ?? "exact")}
        />
      )}
      {examples.length > 0 && rate && (
        <div className="grid gap-1.5">
          <p className="font-medium">{text.fillExamples}</p>
          <Facts
            items={examples.map((one) => [
              nameOfThing(one),
              `${money(...one.usual.$money)} → ${money(priceOf(one, rate, round), currency)}`,
            ])}
          />
        </div>
      )}
      {hasMore && <p className="text-muted-foreground">{text.fillFirst(number(mostPrices))}</p>}
    </FormDialog>
  );
}
