import { RichText } from "pakshi/react";

import type { Plan } from "../plan";
import type { Language, Part } from "../wedding";
import { words } from "../words";
import { Ridge, type Outline } from "./art";

const bands = {
  mehndi: { outline: "low", text: "text-dusk", band: "bg-dusk text-white" },
  wedding: { outline: "peak", text: "text-plum", band: "bg-plum text-white" },
  walk: { outline: "hump", text: "text-mist", band: "bg-mist text-loch" },
} as const satisfies Record<Part, { outline: Outline; text: string; band: string }>;

/** One hill for each day, and the practical things in front of them. */
export function PlanOf({ plan: { days, notes }, language }: { plan: Plan; language: Language }) {
  const say = words[language];
  return (
    <>
      {days.map(({ id, part, title, when, from, until, place, map, wear, words: story }) => (
        <section key={id} className={`relative pt-8 pb-32 sm:pb-48 ${bands[part].band}`}>
          <div className={bands[part].text}>
            <Ridge outline={bands[part].outline} />
          </div>
          <div className="mx-auto grid max-w-6xl gap-x-16 gap-y-8 px-5 md:grid-cols-[2fr_3fr]">
            <header>
              <h2 className="text-4xl sm:text-5xl">{title}</h2>
              <p className="mt-5 text-xl">{when}</p>
              <p className="font-display text-3xl">{until ? `${from} – ${until}` : from}</p>
              <p className="mt-5 whitespace-pre-line">{place}</p>
              {map && (
                <a href={map} className="mt-1 inline-block py-2">
                  {say.map}
                </a>
              )}
            </header>
            <div>
              <RichText value={story} className="prose text-xl" />
              <h3 className="mt-8 text-xl">{say.wear}</h3>
              <p className="mt-1 max-w-[62ch] whitespace-pre-line">{wear}</p>
            </div>
          </div>
        </section>
      ))}
      {notes.length > 0 && (
        <section className="bg-pollen relative pt-8 pb-24">
          <div className="text-pollen">
            <Ridge outline="low" />
          </div>
          <div className="mx-auto max-w-6xl px-5">
            <h2 className="text-4xl sm:text-5xl">{say.goodToKnow}</h2>
            <div className="mt-10 gap-x-16 md:columns-2">
              {notes.map(({ id, title, words: text }) => (
                <article key={id} className="mb-10 break-inside-avoid">
                  <h3 className="mb-2 text-2xl">{title}</h3>
                  <RichText value={text} className="prose" />
                </article>
              ))}
            </div>
          </div>
        </section>
      )}
    </>
  );
}
