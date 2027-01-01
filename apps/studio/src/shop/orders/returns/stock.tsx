import { nameOfThing } from "@repo/definition/values";
import { Section, useFormat } from "@repo/ui";
import type { ReactNode } from "react";

import { useWords } from "../../../i18n/words.ts";
import type { Order } from "../../data.ts";
import type { Inspection } from "./options.ts";
import { words } from "./words.ts";

export function Stock({
  order,
  inspection,
  children,
}: {
  order: Order;
  inspection: Inspection;
  children?: ReactNode;
}) {
  const text = useWords(words);
  const { moment } = useFormat();
  const { parcel, at, by, things } = inspection;
  const title = [text.saved, parcel && text.parcel(parcel)].filter(Boolean).join(" · ");
  return (
    <Section
      title={title}
      description={[
        moment(at),
        by,
        order.receivingLocations?.find((row) => row.id === inspection.location)?.name ??
          inspection.location,
      ]
        .filter(Boolean)
        .join(" · ")}
    >
      <ul className="divide-border divide-y">
        {order.lines.map((line) => {
          const own = things.filter((one) => one.line === line.id);
          if (!own.length) return null;
          const count = (restock: boolean) =>
            own.reduce((n, one) => n + (one.restock === restock ? one.quantity : 0), 0);
          const good = count(true);
          const aside = count(false);
          return (
            <li key={line.id} className="flex flex-wrap justify-between gap-x-3 gap-y-1 py-2">
              <strong>{nameOfThing(line)}</strong>
              <span>
                {good && aside
                  ? text.stock(good, aside)
                  : good
                    ? text.returned(good)
                    : text.held(aside)}
              </span>
            </li>
          );
        })}
      </ul>
      {children}
    </Section>
  );
}
