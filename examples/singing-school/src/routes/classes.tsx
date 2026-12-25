import { createFileRoute, getRouteApi, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useActionState } from "react";

import { book } from "../actions";
import { ComeIn, Problem, WhoComes } from "../components/forms";
import { Day, Time, useTimeZone, WhoseTime } from "../components/time";
import { openClasses } from "../pages";

export const Route = createFileRoute("/classes")({
  loader: () => openClasses(),
  head: () => ({ meta: [{ title: "Group classes | Asha’s Music Room" }] }),
  component: Classes,
});

function Classes() {
  const { classes, names, freeAMonth } = Route.useLoaderData();
  return (
    <main className="page py-12">
      <h1>Sing with others</h1>
      <p className="mt-5 text-xl">
        We meet on a video call, eight people at most, so I hear every one of you. Pay for one class
        at a time. Members come to {freeAMonth} a month for free.
      </p>
      <p className="mt-3">
        The link comes by email the day before, and again an hour before. Cancel at least 24 hours
        before and you get back what you paid with.
      </p>
      {classes[0] ? (
        <>
          <p className="mt-10 font-semibold">
            Times are in <WhoseTime at={classes[0].starts} />.
          </p>
          <ul className="border-ink/20 divide-ink/20 mt-3 divide-y border-y">
            {classes.map((meeting) => (
              <Meeting
                key={`${meeting.classId}${meeting.starts.toISOString()}`}
                meeting={meeting}
                names={names}
              />
            ))}
          </ul>
        </>
      ) : (
        <p className="bg-wall mt-10 rounded-lg p-6">
          No group classes in the next four weeks. <Link to="/lessons">Book a lesson alone</Link>,
          or look again next week.
        </p>
      )}
    </main>
  );
}

const door = getRouteApi("__root__");

type Meeting = Awaited<ReturnType<typeof openClasses>>["classes"][number];

function Meeting({
  meeting: { classId, title, about, minutes, places, left, starts, price, freePlaces },
  names,
}: {
  meeting: Meeting;
  names: string[];
}) {
  const { signedIn } = door.useLoaderData();
  const timeZone = useTimeZone();
  const send = useServerFn(book);
  const [problem, start, sending] = useActionState(
    (_: string | undefined, data: FormData) => send({ data }),
    undefined,
  );
  return (
    <li className="grid gap-x-10 gap-y-3 py-6 lg:grid-cols-[1fr_2fr]">
      <p>
        <span className="block font-semibold">
          <Day at={starts} />
        </span>
        <span className="font-song text-4xl font-bold">
          <Time at={starts} />
        </span>
        <span className="text-leaf"> for {minutes} minutes</span>
      </p>
      <div>
        <h2 className="text-2xl!">{title}</h2>
        <p className="mt-1">{about}</p>
        <Mats places={places} left={left} />
        {left > 0 && !signedIn && (
          <p className="mt-3">
            <ComeIn backTo="/classes">Come in to book for {price}</ComeIn>
          </p>
        )}
        {left > 0 && signedIn && (
          <details className="group mt-3">
            <summary className="button-quiet group-open:hidden">
              {freePlaces ? "Take a free place" : `Book for ${price}`}
            </summary>
            <form action={start} className="bg-wall grid max-w-md gap-4 rounded-lg p-5">
              <input type="hidden" name="classId" value={classId} />
              <input type="hidden" name="starts" value={starts.toISOString()} />
              <input type="hidden" name="timeZone" value={timeZone} />
              <WhoComes names={names} label="Who comes? For a child, the first name is enough." />
              <button className="button" disabled={sending}>
                {freePlaces ? "Take this place for free" : `Pay ${price}`}
              </button>
              {freePlaces > 0 && (
                <p>
                  You have {freePlaces} free {freePlaces === 1 ? "class" : "classes"} left in the
                  month of this class.
                </p>
              )}
              <Problem>{problem}</Problem>
            </form>
          </details>
        )}
      </div>
    </li>
  );
}

/** One mat for each place. The red ones are taken. */
const Mats = ({ places, left }: { places: number; left: number }) => (
  <p className="mt-3 flex items-center gap-3">
    <span className="flex gap-1.5" aria-hidden>
      {Array.from({ length: places }, (_, index) => (
        <span
          key={index}
          className={`h-3.5 w-5 -skew-x-24 rounded-[2px] border-2 ${index < places - left ? "bg-floor border-floor" : "border-leaf"}`}
        />
      ))}
    </span>
    <span>{left ? `${left} of ${places} mats free` : "Full"}</span>
  </p>
);
