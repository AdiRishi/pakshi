import { nameOfThing } from "@repo/definition/values";
import {
  Button,
  FormDialog,
  Loaded,
  MomentField,
  NumberField,
  Section,
  SelectField,
  useForm,
  useFormat,
  useNow,
} from "@repo/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { api, ask } from "../../api.ts";
import { fromLocalInput } from "../../format/clock.ts";
import { useWords } from "../../i18n/words.ts";
import { refreshShopAndMoney } from "../../money/data.ts";
import { useClock } from "../../shell/site.ts";
import { followsSales, type Stock } from "../data.ts";
import type { Item } from "./items.ts";
import { words } from "./words.ts";

/** What staff keep back for somebody, such as for a call that comes back this afternoon. */
export function Held({ item, sold }: { item: Item; sold: readonly Stock[] }) {
  const text = useWords(words);
  const { number, momentInside } = useFormat();
  const client = useQueryClient();
  const [isHolding, setIsHolding] = useState(false);
  const query = useQuery({ ...ask("stock.reservations", { item: item.id }), ...followsSales });
  const canHold = sold.length > 0 && item.free !== null;
  return (
    <Section
      title={text.reservations}
      description={text.reservationsWhy}
      {...(canHold && { action: { label: text.hold, onAction: () => setIsHolding(true) } })}
    >
      <Loaded from={query}>
        {(all) => {
          const held = all.filter(({ status }) => status === "held");
          const byOrders = item.held - held.reduce((sum, { units }) => sum + units, 0);
          return (
            <>
              {byOrders > 0 && <p>{text.heldByOrders(byOrders)}</p>}
              {!held.length && byOrders <= 0 && (
                <p className="text-muted-foreground">{text.noReservations}</p>
              )}
              <ul aria-label={text.reservations} className="divide-border divide-y empty:hidden">
                {held.map(({ id, units, until, by, forEdit }) => (
                  <li key={id} className="flex items-center justify-between gap-4 py-2">
                    <span>
                      <span className="font-semibold">{number(units)}</span>{" "}
                      {text.heldUntil(momentInside(until))}
                      {by !== null && <span className="text-muted-foreground block">{by}</span>}
                    </span>
                    {forEdit ? (
                      <span>{text.forEdit}</span>
                    ) : (
                      <Button
                        label={text.release}
                        about={text.heldUntil(momentInside(until))}
                        onAction={async () => {
                          await api.call("stock.release", { id });
                          await refreshShopAndMoney(client);
                        }}
                      />
                    )}
                  </li>
                ))}
              </ul>
            </>
          );
        }}
      </Loaded>
      {isHolding && <Hold sold={sold} close={() => setIsHolding(false)} />}
    </Section>
  );
}

function Hold({ sold, close }: { sold: readonly Stock[]; close: () => void }) {
  const text = useWords(words);
  const client = useQueryClient();
  const clock = useClock();
  const now = useNow();
  const [id] = useState(() => crypto.randomUUID());
  const form = useForm<{ variant: string | null; units: number | null; until: string | null }>({
    saved: { variant: sold[0]?.variant ?? null, units: 1, until: null },
    required: ["variant", "units", "until"],
    check: ({ until }) => ({
      until:
        until !== null && (fromLocalInput(until, clock) ?? 0) <= now ? text.stillToCome : undefined,
    }),
    save: async ({ variant, units, until }) => {
      const end = until === null ? null : fromLocalInput(until, clock);
      if (variant === null || units === null || !end) return;
      await api.call("stock.reserve", { id, until: end, lines: [{ variant, units }] });
      await refreshShopAndMoney(client);
    },
  });
  return (
    <FormDialog
      isOpen
      onOpenChange={close}
      title={text.hold}
      form={form}
      submit={text.hold}
      done={text.saved}
    >
      {sold.length > 1 && (
        <SelectField
          label={text.whichOne}
          choices={sold.map((one) => ({ value: one.variant, label: nameOfThing(one) }))}
          {...form.field("variant")}
        />
      )}
      <NumberField label={text.howMany} min={1} {...form.field("units")} />
      <MomentField label={text.until} hint={text.untilWhy} {...form.field("until")} />
    </FormDialog>
  );
}
