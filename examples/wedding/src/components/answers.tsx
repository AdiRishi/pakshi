import type { ReactNode } from "react";

import type { Invitation } from "../invitation";
import { mains } from "../wedding";
import { words } from "../words";
import { Art } from "./art";

function Line({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="border-petal grid grid-cols-[3fr_2fr] gap-x-4 border-t-2 py-2.5">
      <dt>{name}</dt>
      <dd className="font-bold wrap-break-word whitespace-pre-line">{children}</dd>
    </div>
  );
}

/** What a household has told us so far, with a place card for each person. */
export function AnswersOf({ invitation }: { invitation: Invitation }) {
  const { language, guests, parts, song } = invitation;
  const say = words[language];
  const said = (answer: string | null) =>
    answer === "Yes" ? say.yes : answer === "No" ? say.no : (answer ?? say.noAnswer);
  return (
    <>
      <div className="grid items-start gap-6 md:grid-cols-2">
        {guests.map((guest) => {
          const comes = guest.wedding === "Yes";
          const main = comes && mains.find((one) => one === guest.dinner);
          const child = comes && guest.age === "Child";
          return (
            <article key={guest.id} className="bg-blush shadow-paper rounded-xs p-6 sm:p-8">
              <div className="flex items-start justify-between gap-4">
                <h3 className="text-wine min-w-0 pt-2 text-4xl wrap-break-word">{guest.name}</h3>
                {(main || child) && (
                  <Art
                    of={main || "pasta"}
                    className="-mt-3 -mr-3 size-28 shrink-0 sm:-mt-4 sm:-mr-4 sm:size-32"
                  />
                )}
              </div>
              <dl className="mt-4">
                {parts.map((part) => (
                  <Line key={part} name={say.partNames[part]}>
                    {said(guest[part])}
                  </Line>
                ))}
                {main && <Line name={say.dinner}>{say.dinners[main].name}</Line>}
                {child && <Line name={say.dinner}>{say.childDinnerName}</Line>}
                {guest.allergies && <Line name={say.allergies}>{guest.allergies}</Line>}
              </dl>
              {guest.bus && <p className="border-petal border-t-2 pt-3 font-bold">{say.hasSeat}</p>}
            </article>
          );
        })}
      </div>
      {song && (
        <p className="font-display mt-10 text-3xl">
          {say.yourSong}: {song}
        </p>
      )}
    </>
  );
}
