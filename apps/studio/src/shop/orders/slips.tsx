import { addressLines, nameOfThing, dayOf, dayText, localeFor } from "@repo/definition/values";
import { useEffect, useEffectEvent } from "react";
import { createPortal } from "react-dom";

import { useSite } from "../../shell/site.ts";
import type { Slip } from "../data.ts";

/** The slip goes to the buyer, so it is in the language of their order. */
const words = {
  en: { order: "Order", wish: "Your wish:", thanks: "Thank you for your order." },
  fr: { order: "Commande", wish: "Votre souhait :", thanks: "Merci pour votre commande." },
};

/** Opens the browser's window for printing, with one sheet for each order. */
export function Slips({ slips, onDone }: { slips: readonly Slip[]; onDone: () => void }) {
  const done = useEffectEvent(onDone);
  useEffect(() => {
    const finish = () => done();
    window.addEventListener("afterprint", finish);
    window.print();
    return () => window.removeEventListener("afterprint", finish);
  }, []);
  return createPortal(
    <div className="only-printed">
      {slips.map((slip) => (
        <Sheet key={slip.number} slip={slip} />
      ))}
    </div>,
    document.body,
  );
}

function Sheet({ slip }: { slip: Slip }) {
  const { name: shop, timeZone, languages } = useSite();
  const { number, name, address, delivery, language, paidAt, things } = slip;
  const say = words[language.startsWith("fr") ? "fr" : "en"];
  return (
    <article lang={language} className="break-after-page last:break-after-auto">
      <header className="flex justify-between gap-8 border-b pb-4">
        <h1 className="text-xl">{shop}</h1>
        <p className="text-right">
          <strong className="block text-xl">
            {say.order} {number}
          </strong>
          {dayText(dayOf(paidAt, timeZone), localeFor(language, languages))}
        </p>
      </header>
      <address className="my-10 text-lg leading-relaxed not-italic">
        {[name, ...(address ? addressLines(address, language) : [delivery])].map((line, index) => (
          <span key={index} className="block">
            {line}
          </span>
        ))}
      </address>
      <table className="w-full border-collapse">
        <tbody>
          {things.map(({ quantity, sku, note, ...thing }, index) => (
            <tr key={index} className="border-t align-top last:border-b">
              <td className="w-14 py-3 text-lg font-semibold">{quantity} ×</td>
              <td className="py-3 pr-4">
                {nameOfThing(thing)}
                {note && (
                  <em className="block">
                    {say.wish} {note}
                  </em>
                )}
              </td>
              <td className="py-3 text-right">{sku}</td>
              <td className="w-10 py-3 pl-4">
                {/* For a pen, by whoever packs it. */}
                <span className="block size-5 border" />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-8">{say.thanks}</p>
    </article>
  );
}
