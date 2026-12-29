import { createFileRoute, getRouteApi, Link } from "@tanstack/react-router";
import { ActionForm } from "pakshi/react";

import { book } from "../actions";
import { Entrance } from "../components/Entrance";
import { ComeIn, Problem, WhoComes } from "../components/forms";
import { Mats } from "../components/Mats";
import { Time, useTimeZone, WhoseTime } from "../components/time";
import { openClasses } from "../pages";
import { dayIn } from "../when";

export const Route = createFileRoute("/classes")({
  loader: () => openClasses(),
  head: () => ({ meta: [{ title: "Group classes | Asha’s Music Room" }] }),
  component: Classes,
});

function Classes() {
  const { classes, names, freeAMonth } = Route.useLoaderData();
  const timeZone = useTimeZone();
  const days = Map.groupBy(classes, ({ starts }) => dayIn(timeZone, starts));
  return (
    <main>
      <Entrance title="Sing with others" picture="class">
        <p>
          We meet on a video call, eight people at most, so I hear every one of you. Pay for one
          class at a time. Members come to {freeAMonth} a month for free.
        </p>
        <p className="text-lg">
          The link comes by email the day before, and again an hour before. Cancel at least 24 hours
          before and you get back what you paid with.
        </p>
      </Entrance>
      <div className="page py-12">
        {classes[0] ? (
          <>
            <p className="font-semibold">
              Times are in <WhoseTime at={classes[0].starts} />.
            </p>
            {[...days].map(([day, meetings]) => (
              <section
                key={day}
                className="border-lac mt-8 grid gap-x-12 border-t-2 pt-5 lg:grid-cols-[1fr_3fr]"
              >
                <h2 className="text-3xl!">{day}</h2>
                <ul className="divide-slate/30 divide-y">
                  {meetings.map((meeting) => (
                    <Meeting
                      key={`${meeting.classId}${meeting.starts.toISOString()}`}
                      meeting={meeting}
                      names={names}
                    />
                  ))}
                </ul>
              </section>
            ))}
          </>
        ) : (
          <p className="panel">
            No group classes in the next four weeks. <Link to="/lessons">Book a lesson alone</Link>,
            or look again next week.
          </p>
        )}
      </div>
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
  return (
    <li className="grid gap-x-10 gap-y-3 py-6 sm:grid-cols-[15rem_1fr] lg:first:pt-0">
      <p>
        <span className="font-song text-lac block text-5xl leading-none font-bold tracking-tight whitespace-nowrap">
          <Time at={starts} />
        </span>
        <span className="mt-2 block">for {minutes} minutes</span>
      </p>
      <div className="grid justify-items-start gap-3">
        <h3 className="text-3xl!">{title}</h3>
        <p>{about}</p>
        <Mats places={places} left={left} />
        {left > 0 && !signedIn && <ComeIn backTo="/classes">Come in to book for {price}</ComeIn>}
        {left > 0 && signedIn && (
          <details>
            <summary className="button-quiet">
              {freePlaces ? "Take a free place" : `Book for ${price}`}
            </summary>
            <ActionForm
              action={book}
              values={{ classId, starts, timeZone }}
              className="panel mt-4 grid max-w-md gap-4"
            >
              {(form) => (
                <>
                  <WhoComes
                    {...form.field("who")}
                    names={names}
                    label="Who comes? For a child, the first name is enough."
                  />
                  <button className="button" disabled={form.pending}>
                    {freePlaces ? "Take this place for free" : `Pay ${price}`}
                  </button>
                  {freePlaces > 0 && (
                    <p>
                      You have {freePlaces} free {freePlaces === 1 ? "class" : "classes"} left in
                      the month of this class.
                    </p>
                  )}
                  <Problem>{form.refused?.message}</Problem>
                </>
              )}
            </ActionForm>
          </details>
        )}
      </div>
    </li>
  );
}
