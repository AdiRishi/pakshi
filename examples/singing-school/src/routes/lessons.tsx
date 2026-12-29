import { createFileRoute, getRouteApi, Link } from "@tanstack/react-router";
import { ActionForm } from "pakshi/react";

import { bookAlone } from "../actions";
import { Entrance } from "../components/Entrance";
import { ComeIn, Problem, WhoComes } from "../components/forms";
import { useTimeZone, WhoseTime } from "../components/time";
import { openLessons } from "../pages";
import { dayIn, timeIn } from "../when";

export const Route = createFileRoute("/lessons")({
  loader: () => openLessons(),
  head: () => ({ meta: [{ title: "Lessons alone | Asha’s Music Room" }] }),
  component: Lessons,
});

const door = getRouteApi("__root__");

function Lessons() {
  const { signedIn } = door.useLoaderData();
  const { times, price, names } = Route.useLoaderData();
  const timeZone = useTimeZone();
  const [first] = times;
  const days = Map.groupBy(times, (starts) => dayIn(timeZone, starts));
  return (
    <main>
      <Entrance title="Forty-five minutes, only us" picture="lesson">
        <p>
          Bring the phrase that won’t behave, the exam that scares you, or the song your grandmother
          used to sing. One lesson costs {price}.
        </p>
        <p className="text-lg">
          The link comes by email the day before, and again an hour before. Cancel at least 24 hours
          before and your money comes back.
        </p>
      </Entrance>
      {first ? (
        <ActionForm
          action={bookAlone}
          values={{ timeZone }}
          className="page grid gap-x-16 gap-y-8 py-12 lg:grid-cols-[2fr_1fr]"
        >
          {(form) => (
            <>
              <div>
                <p className="font-semibold">
                  Times are in <WhoseTime at={first} />.
                </p>
                <div className="border-lac divide-slate/30 mt-4 divide-y border-t-2">
                  {[...days].map(([day, starts]) => (
                    <fieldset key={day} className="grid gap-3 py-5 sm:grid-cols-[17rem_1fr]">
                      <legend className="font-song float-left text-2xl font-semibold sm:contents">
                        <span className="font-song text-2xl font-semibold">{day}</span>
                      </legend>
                      <div className="flex flex-wrap gap-2">
                        {starts.map((at) => (
                          <label
                            key={at.toISOString()}
                            className="border-slate hover:bg-mist has-checked:bg-lac has-checked:text-jasmine has-checked:border-lac has-focus-visible:outline-mango cursor-pointer border-2 px-4 py-2 font-medium has-focus-visible:outline-3"
                          >
                            <input
                              {...form.option("starts", at.toISOString())}
                              className="sr-only"
                            />
                            {timeIn(timeZone, at)}
                          </label>
                        ))}
                      </div>
                    </fieldset>
                  ))}
                </div>
              </div>
              <div className="panel grid content-start gap-4 self-start lg:sticky lg:top-6">
                {signedIn ? (
                  <>
                    <WhoComes
                      {...form.field("who")}
                      names={names}
                      label="Who comes? For a child, the first name is enough."
                    />
                    <button className="button" disabled={form.pending}>
                      Pay {price}
                    </button>
                    <Problem>{form.refused?.message ?? form.errors.starts}</Problem>
                  </>
                ) : (
                  <>
                    <p>Is there a time that suits you? Come in, and it is yours for {price}.</p>
                    <ComeIn backTo="/lessons">Come in to book</ComeIn>
                  </>
                )}
              </div>
            </>
          )}
        </ActionForm>
      ) : (
        <div className="page py-12">
          <p className="panel">
            All my hours are taken at the moment. I open new ones most weeks. Until then,{" "}
            <Link to="/classes">sing with the others</Link>.
          </p>
        </div>
      )}
    </main>
  );
}
