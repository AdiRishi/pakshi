import { RichText } from "pakshi/react";
import type { ReactNode } from "react";

import type { Plan } from "../plan";
import type { Language, Part } from "../wedding";
import { words } from "../words";
import { Art } from "./art";

const looks = {
  mehndi: {
    paper: "bg-sun",
    side: "",
    picture: <Art later of="hands" className="-mb-px h-auto w-full max-w-md lg:max-w-none" />,
    stands: "self-end",
  },
  wedding: {
    paper: "bg-fir text-white",
    side: "lg:col-start-2",
    picture: <Art later of="cow" className="-mb-px h-auto w-full max-w-md lg:max-w-none" />,
    stands: "self-end",
  },
  walk: {
    paper: "bg-mist",
    side: "",
    picture: (
      <Art
        later
        of="falls"
        className="h-auto w-full max-w-md drop-shadow-[0_14px_16px_rgb(18_54_47/0.35)] lg:max-w-none"
      />
    ),
    stands: "self-center pb-20 lg:pb-28",
  },
} as const satisfies Record<
  Part,
  { paper: string; side: string; picture: ReactNode; stands: string }
>;

/** One sheet of paper for each day, and the practical things at the end. */
export function PlanOf({ plan: { days, notes }, language }: { plan: Plan; language: Language }) {
  const say = words[language];
  return (
    <>
      {days.map(({ id, part, title, when, from, until, place, map, wear, words: story }) => (
        <section key={id} className={`cut-edge ${part ? looks[part].paper : ""}`}>
          <div className="mx-auto grid max-w-7xl gap-x-20 px-5 sm:px-8 lg:grid-cols-2">
            {part && (
              <div
                className={`row-start-2 flex justify-center lg:row-start-1 ${looks[part].side} ${looks[part].stands}`}
              >
                {looks[part].picture}
              </div>
            )}
            <div className="pt-20 pb-14 lg:row-start-1 lg:pt-28 lg:pb-28">
              <h2 className="text-5xl sm:text-6xl lg:text-7xl">{title}</h2>
              <p className="font-display mt-5 text-2xl sm:text-3xl">
                {when}, {until ? `${from}–${until}` : from}
              </p>
              <p className="mt-5 text-xl whitespace-pre-line">{place}</p>
              {map && (
                <a href={map} className="inline-block py-2 text-xl">
                  {say.map}
                </a>
              )}
              <RichText value={story} className="prose schedule mt-8 text-xl" />
              <h3 className="mt-10 text-3xl">{say.wear}</h3>
              <p className="mt-3 max-w-[58ch] text-xl whitespace-pre-line">{wear}</p>
            </div>
          </div>
        </section>
      ))}
      {notes.length > 0 && (
        <section className="cut-edge bg-petal">
          <div className="mx-auto max-w-7xl px-5 pt-20 pb-20 sm:px-8 lg:pt-28">
            <h2 className="text-5xl sm:text-6xl lg:text-7xl">{say.goodToKnow}</h2>
            <div className="mt-12 gap-x-20 md:columns-2">
              {notes.map(({ id, title, words: text }) => (
                <article key={id} className="mb-12 break-inside-avoid">
                  <h3 className="mb-3 text-3xl">{title}</h3>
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
