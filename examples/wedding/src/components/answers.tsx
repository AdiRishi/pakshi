import type { Invitation } from "../invitation";
import { mains } from "../wedding";
import { words } from "../words";

type Guest = Invitation["guests"][number];

/** What a household has told us so far. */
export function AnswersOf({ invitation }: { invitation: Invitation }) {
  const { language, guests, parts, song } = invitation;
  const say = words[language];
  const said = { Yes: say.yes, No: say.no };
  const dinnerOf = ({ age, dinner }: Guest) => {
    const main = mains.find((one) => one === dinner);
    if (main) return say.dinners[main].name;
    return age === "Child" ? say.childDinnerName : null;
  };
  return (
    <>
      {guests.map((guest) => (
        <div key={guest.id} className="border-plum border-t-2 py-6">
          <h3 className="text-2xl">{guest.name}</h3>
          <dl className="mt-3 grid gap-x-6 gap-y-1 sm:grid-cols-[1fr_1fr]">
            {parts.map((part) => (
              <div key={part} className="contents">
                <dt>{say.partNames[part]}</dt>
                <dd className="mb-2 font-bold sm:mb-0">
                  {guest[part] ? said[guest[part]] : say.noAnswer}
                </dd>
              </div>
            ))}
            {guest.wedding === "Yes" && dinnerOf(guest) && (
              <>
                <dt>{say.dinner}</dt>
                <dd className="mb-2 font-bold sm:mb-0">{dinnerOf(guest)}</dd>
              </>
            )}
            {guest.allergies && (
              <>
                <dt>{say.allergies}</dt>
                <dd className="mb-2 font-bold sm:mb-0">{guest.allergies}</dd>
              </>
            )}
          </dl>
          {guest.bus && <p className="mt-2">{say.hasSeat}</p>}
        </div>
      ))}
      {song && (
        <p className="border-plum border-t-2 py-6">
          {say.yourSong}: <b>{song}</b>
        </p>
      )}
    </>
  );
}
