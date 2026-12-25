import { nameOfThing } from "@repo/definition/values";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Checkbox } from "../../components/checkbox.tsx";
import { Section } from "../../layout/page.tsx";
import type { Order } from "../data.ts";
import { PrintSlips } from "./print-slips.tsx";

/** What goes in, to tick off while packing. Nobody else sees the ticks. */
export function Parcel({ order }: { order: Order }) {
  const { t } = useTranslation();
  const [packed, setPacked] = useState<ReadonlySet<string>>(new Set());
  const lines = order.lines.filter(({ left }) => left > 0);
  return (
    <Section title={t("orders.goesIn")} actions={<PrintSlips orders={[order]} />}>
      <ul className="divide-line border-line divide-y border-y">
        {lines.map(({ id, left, sku, note, ...thing }) => {
          const isPacked = packed.has(id);
          return (
            <li key={id}>
              <Checkbox
                isRow
                label={
                  <span className={isPacked ? "text-muted-foreground" : "font-medium"}>
                    {left > 1 && (
                      <strong className="bg-beak-wash text-beak-ink mr-2 rounded px-1.5 py-0.5">
                        {left} ×
                      </strong>
                    )}
                    {nameOfThing(thing)}
                  </span>
                }
                help={sku ?? undefined}
                checked={isPacked}
                onChange={(isOn) => {
                  const next = new Set(packed);
                  if (isOn) next.add(id);
                  else next.delete(id);
                  setPacked(next);
                }}
              />
              {note && (
                <p className="bg-beak-wash text-beak-ink mb-3 ml-9 rounded-lg px-3 py-2 text-pretty">
                  {t("orders.wish", { note })}
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </Section>
  );
}
