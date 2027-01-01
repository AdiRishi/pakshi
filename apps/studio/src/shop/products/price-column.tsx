import { amountReader } from "@repo/definition/numbers";
import { wireMoney } from "@repo/definition/wire";
import { toast, type Column } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { useState, type ClipboardEvent } from "react";

import { ask } from "../../api.ts";
import { Button } from "../../components/button.tsx";
import { LeaveGuard } from "../../components/leave-guard.tsx";
import { Alert } from "../../components/states.tsx";
import { useExplain } from "../../errors.ts";
import { useWords } from "../../i18n/words.ts";
import { AmountInput } from "../../money/amount-input.tsx";
import { useMoney } from "../../money/names.ts";
import { useCan } from "../../shell/me.ts";
import { useClock, useSite } from "../../shell/site.ts";
import { useMainMarketName } from "../markets.ts";
import { words as availabilityWords } from "./availability-words.ts";
import { words } from "./list-words.ts";
import { usePricing } from "./use-pricing.ts";

/** The product list edits regular prices in the main market, regardless of the availability filter. */
export function usePriceColumn<Row extends { readonly id: string; readonly title: string }>(
  rows: readonly Row[],
) {
  const text = useWords(words);
  const { marketName } = useWords(availabilityWords);
  const mainMarketName = useMainMarketName();
  const { shop } = useSite();
  const { locale } = useClock();
  const money = useMoney();
  const explain = useExplain();
  const can = useCan();
  const seesMoney = can("payments.read");
  const [editing, setEditing] = useState(false);
  const { data = [], error } = useQuery({
    ...ask("shop.price_list", { products: rows.map(({ id }) => id) }),
    enabled: seesMoney && rows.length > 0,
  });
  const prices = new Map(data.map((price) => [price.product, price]));
  const ordered = rows.flatMap(({ id }) =>
    (prices.get(id)?.variants ?? []).map((one) => ({ ...one, product: id })),
  );
  const pricing = usePricing(ordered);
  const { currency, count, save } = pricing;
  const market = marketName(mainMarketName(shop?.deliverTo ?? []), currency);
  const label = `${text.price} · ${market}`;

  function paste(event: ClipboardEvent, variant: string) {
    const cells = event.clipboardData.getData("text/plain").trimEnd().split(/\r?\n/u);
    if (cells.length < 2 && !cells[0]?.includes("\t")) return;
    event.preventDefault();
    const start = ordered.findIndex((one) => one.variant === variant);
    const amounts = cells.map(amountReader({ source: "localized", locale, currency }));
    if (
      cells.some((cell) => cell.includes("\t")) ||
      start + cells.length > ordered.length ||
      amounts.some(({ state }) => state !== "valid")
    )
      return toast.error(text.pasteProblem);
    for (const [index, amount] of amounts.entries()) {
      const row = ordered[start + index];
      if (row && amount.state === "valid")
        pricing.type(row.product, [row.variant], "price", wireMoney(amount.units, currency));
    }
  }

  const cell = ({ id, title }: Row) => {
    const price = prices.get(id);
    if (!price) return "";
    if (!editing) {
      let amount = text.noPrice;
      if (price.from && price.to) {
        const [from, to] = [money(price.from), money(price.to)];
        amount = from === to ? from : text.fromTo(from, to);
      }
      return (
        <>
          <span className="@2xl:hidden">{label} · </span>
          {amount}
        </>
      );
    }
    return (
      <div className="grid justify-items-end gap-2">
        {price.variants.map(({ variant, name }) => (
          <div
            key={variant}
            className="flex flex-wrap items-center justify-end gap-2"
            onPaste={(event) => paste(event, variant)}
          >
            {name && <span className="text-muted-foreground text-sm">{name}</span>}
            <span className="w-36">
              <AmountInput
                label={[title, name, label].filter(Boolean).join(", ")}
                column="price"
                currency={currency}
                value={pricing.value(variant, "price")}
                {...pricing.inputOf(variant, "price")}
                readOnly={save.isPending}
                onChange={(next, text) => pricing.type(id, [variant], "price", next, text)}
              />
            </span>
          </div>
        ))}
      </div>
    );
  };
  const columns: Column<Row>[] = seesMoney ? [{ name: "price", label, isNumber: true, cell }] : [];
  const problem = error ?? save.error;
  return {
    columns,
    choice: can("prices.edit") && (
      <Button
        wraps
        disabled={save.isPending}
        onClick={() => {
          if (editing) pricing.discard();
          setEditing(!editing);
        }}
      >
        {editing ? (count ? text.discardPrices : text.done) : `${text.editPrices} · ${market}`}
      </Button>
    ),
    footer: (
      <>
        {problem && <Alert>{explain(problem)}</Alert>}
        {editing && (
          <div className="bg-paper border-line sticky bottom-0 z-10 flex flex-wrap items-center gap-3 border-t py-3">
            <Button
              variant="primary"
              wraps
              pending={save.isPending}
              disabled={!count || pricing.isWrong}
              onClick={() => save.mutate(undefined)}
            >
              {text.savePrices} · {market}
            </Button>
            <p className="text-muted-foreground flex-1 basis-60 text-sm text-pretty">
              {text.priceHelp}
            </p>
          </div>
        )}
        <LeaveGuard isUnsaved={() => count > 0} warns={count > 0} />
      </>
    ),
  };
}
