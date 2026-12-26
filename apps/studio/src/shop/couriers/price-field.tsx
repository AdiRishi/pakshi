import { Button, Loading, Notice, RadioField, useUi } from "@repo/ui";
import { useState } from "react";

import { useWords } from "../../i18n/words.ts";
import { useMoney } from "../../money/names.ts";
import type { Order } from "../data.ts";
import type { Offer, usePrices } from "./prices.ts";
import { words } from "./words.ts";

/** So many are quick to compare. */
const mostAtFirst = 4;

interface PriceFieldProps {
  order: Order;
  prices: ReturnType<typeof usePrices>;
  chosen: Offer | undefined;
  onChoose: (key: string) => void;
  error: string | undefined;
}

/** What the couriers ask for a parcel, beside what its buyer paid for the delivery. */
export function PriceField({ order, prices, chosen, onChoose, error }: PriceFieldProps) {
  const text = useWords(words);
  const { texts, explain } = useUi();
  const money = useMoney();
  const [isLong, setIsLong] = useState(false);
  const { offers, isAsking, refusals } = prices;
  const { delivery, deliveryPrice } = order;
  const shown = isLong ? offers : offers.slice(0, mostAtFirst);
  const paid = deliveryPrice.$money && deliveryPrice.$money[0] > 0 ? money(deliveryPrice) : null;
  return (
    <>
      {isAsking ? (
        <Loading lines={6} />
      ) : (
        offers.length > 0 && (
          <div>
            <RadioField
              label={text.prices}
              hint={paid === null ? undefined : text.buyerPaid(delivery, paid)}
              choices={(chosen && !shown.includes(chosen) ? [...shown, chosen] : shown).map(
                ({ key, service, price, days }) => ({
                  value: key,
                  label: [money(price), service, days !== null && text.days(days)]
                    .filter(Boolean)
                    .join(", "),
                }),
              )}
              value={chosen?.key ?? null}
              onChange={(key) => key !== null && onChoose(key)}
            />
            {offers.length > shown.length && (
              <div className="-ms-3">
                <Button
                  label={text.more(offers.length - shown.length)}
                  variant="quiet"
                  onAction={() => setIsLong(true)}
                />
              </div>
            )}
          </div>
        )
      )}
      {!isAsking &&
        refusals.map(({ courier, error: why, refetch }) => (
          <Notice
            key={courier}
            tone="bad"
            actions={[
              {
                label: texts.tryAgain,
                onAction: async () => {
                  await refetch();
                },
              },
            ]}
          >
            {explain(why)}
          </Notice>
        ))}
      {error !== undefined && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </>
  );
}
