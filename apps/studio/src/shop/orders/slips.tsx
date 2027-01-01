import { dayOf, dayText, localeFor } from "@repo/definition/time";
import { nameOfThing } from "@repo/definition/values";
import { Printout, Sheet, toast } from "@repo/ui";
import { useMemo, useState } from "react";

import { api, type Question } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { useSite } from "../../shell/site.ts";
import type { Slip } from "../data.ts";
import { words as ofOrders } from "./words.ts";

/** The slip goes to the buyer, so it is in the language of their order. */
const words = {
  en: {
    order: (number: string) => `Order ${number}`,
    wish: (note: string) => `Your wish: ${note}`,
    later: "This comes in another parcel:",
    collect: (amount: string) => `To pay at the door: ${amount}`,
    cashDue: "Cash on delivery. Confirm the amount before handover.",
    thanks: "Thank you for your order.",
  },
  fr: {
    order: (number: string) => `Commande ${number}`,
    wish: (note: string) => `Votre souhait : ${note}`,
    later: "Ceci arrive dans un autre colis :",
    collect: (amount: string) => `À payer à la livraison : ${amount}`,
    cashDue: "Paiement en espèces à la livraison. Confirmez le montant avant de remettre le colis.",
    thanks: "Merci pour votre commande.",
  },
};

/** Prints what goes into some parcels, with a sheet for each. */
export function useSlips() {
  const { nothingToPrint } = useWords(ofOrders);
  const [slips, setSlips] = useState<readonly Slip[]>();
  const done = useMemo(() => () => setSlips(undefined), []);
  return {
    /** `only` is the parcel of a single order, or what somebody has chosen for its next one. */
    print: async (orders: readonly string[], only?: Question<"orders.slips">["only"]) => {
      const found = await api.call("orders.slips", { orders, ...(only && { only }) });
      if (found.length) setSlips(found);
      else toast.error(nothingToPrint);
    },
    printout: slips && (
      <Printout onDone={done}>
        {slips.map((slip, index) => (
          <SlipSheet key={index} slip={slip} />
        ))}
      </Printout>
    ),
  };
}

function SlipSheet({ slip }: { slip: Slip }) {
  const { name: shop, timeZone, languages } = useSite();
  const { number, name, address, delivery, language, paidAt, collect, things, later } = slip;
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
        {slip.cashDue && (
          <p className="border-foreground mt-6 border-2 p-3 text-lg font-semibold">
            {collect ? say.collect(collect) : say.cashDue}
          </p>
        )}
        <Things things={things} say={say} />
        {later.length > 0 && (
          <>
            <p className="mt-8">{say.later}</p>
            <Things things={later} say={say} />
          </>
        )}
        <p className="mt-8">{say.thanks}</p>
      </Sheet>
    </div>
  );
}

interface ThingsProps {
  things: Slip["things"];
  say: (typeof words)["en"];
}

const Things = ({ things, say }: ThingsProps) => (
  <ul className="border-border divide-border mt-4 divide-y border-y">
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
);
