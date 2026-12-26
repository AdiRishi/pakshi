import { dayOf, dayText, localeFor, nameOfThing } from "@repo/definition/values";
import { Printout, Sheet, toast } from "@repo/ui";
import { useMemo, useState } from "react";

import { api } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { useSite } from "../../shell/site.ts";
import type { Slip } from "../data.ts";
import { words as ofOrders } from "./words.ts";

/** The slip goes to the buyer, so it is in the language of their order. */
const words = {
  en: {
    order: (number: string) => `Order ${number}`,
    wish: (note: string) => `Your wish: ${note}`,
    thanks: "Thank you for your order.",
  },
  fr: {
    order: (number: string) => `Commande ${number}`,
    wish: (note: string) => `Votre souhait : ${note}`,
    thanks: "Merci pour votre commande.",
  },
};

/** Prints what goes into some parcels, with a sheet for each. */
export function useSlips() {
  const { nothingToPrint } = useWords(ofOrders);
  const [slips, setSlips] = useState<readonly Slip[]>();
  const done = useMemo(() => () => setSlips(undefined), []);
  return {
    print: async (orders: readonly string[]) => {
      const found = await api.call("orders.slips", { orders });
      if (found.length) setSlips(found);
      else toast.error(nothingToPrint);
    },
    printout: slips && (
      <Printout onDone={done}>
        {slips.map((slip) => (
          <SlipSheet key={slip.number} slip={slip} />
        ))}
      </Printout>
    ),
  };
}

function SlipSheet({ slip }: { slip: Slip }) {
  const { name: shop, timeZone, languages } = useSite();
  const { number, name, address, delivery, language, paidAt, things } = slip;
  const say = words[language.startsWith("fr") ? "fr" : "en"];
  return (
    <div lang={language}>
      <Sheet
        title={say.order(number)}
        sender={
          <>
            <strong className="block">{shop}</strong>
            {dayText(dayOf(paidAt, timeZone), localeFor(language, languages))}
          </>
        }
      >
        <address className="text-lg not-italic">
          {(address?.lines ?? [name, delivery]).map((line, index) => (
            <span key={index} className="block">
              {line}
            </span>
          ))}
        </address>
        <ul className="border-border divide-border mt-8 divide-y border-y">
          {things.map(({ quantity, sku, note, ...thing }, index) => (
            <li key={index} className="flex gap-4 py-2.5">
              <span className="w-10 shrink-0 font-semibold">{quantity} ×</span>
              <span className="min-w-0 flex-1">
                {nameOfThing(thing)}
                {note && <em className="block">{say.wish(note)}</em>}
              </span>
              <span>{sku}</span>
              {/* For a pen, by whoever packs it. */}
              <span className="border-foreground size-4 shrink-0 border" />
            </li>
          ))}
        </ul>
        <p className="mt-8">{say.thanks}</p>
      </Sheet>
    </div>
  );
}
