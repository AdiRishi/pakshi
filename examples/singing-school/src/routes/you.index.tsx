import { createFileRoute, Link } from "@tanstack/react-router";
import { useAction } from "pakshi/react";
import { useState } from "react";
import { z } from "zod";

import { cancelVisit } from "../actions";
import { Entrance } from "../components/Entrance";
import { LessonsDone } from "../components/LessonsDone";
import { MembershipState } from "../components/MembershipState";
import { PaymentOnItsWay } from "../components/PaymentOnItsWay";
import { Day, Time, WhoseTime } from "../components/time";
import { openRoom } from "../pages";

export const Route = createFileRoute("/you/")({
  validateSearch: z.object({ payment: z.string().optional() }),
  loaderDeps: ({ search }) => search,
  loader: ({ deps }) => openRoom(deps),
  head: () => ({ meta: [{ title: "Your room | Asha’s Music Room" }] }),
  component: Room,
});

function Room() {
  const { name, waitsFor, visits, attendance, courses, membership } = Route.useLoaderData();
  const [said, setSaid] = useState<string>();
  return (
    <main>
      <Entrance title={name ? `Good morning, ${name}` : "Good morning"} />
      <div className="page grid gap-16 py-12">
        <PaymentOnItsWay title={waitsFor} />

        <section>
          <h2>When we meet</h2>
          {said && (
            <output className="bg-jasmine border-mango mt-4 block border-l-8 px-4 py-3 font-medium">
              {said}
            </output>
          )}
          {visits[0] ? (
            <>
              <ul className="border-lac divide-slate/30 mt-6 divide-y border-t-2">
                {visits.map((visit) => (
                  <Visit key={visit.id} visit={visit} onCancelled={setSaid} />
                ))}
              </ul>
              <p className="mt-3">
                Times are in <WhoseTime at={visits[0].starts} />. The link for the call comes by
                email.
              </p>
            </>
          ) : (
            <p className="mt-3">
              Nothing yet. <Link to="/classes">Sing with others</Link>, or{" "}
              <Link to="/lessons">come alone</Link>.
            </p>
          )}
        </section>

        {attendance.length > 0 && (
          <section>
            <h2>Recent attendance</h2>
            <ul className="border-lac divide-slate/30 mt-6 divide-y border-t-2">
              {attendance.map(({ id, title, who, starts }) => (
                <li key={id} className="py-3">
                  <strong>{who} was marked present</strong> for {title} on <Day at={starts} />,{" "}
                  <Time at={starts} />.
                </li>
              ))}
            </ul>
          </section>
        )}

        <section>
          <h2>Your courses</h2>
          {courses.length ? (
            <ul className="mt-6 grid gap-x-16 gap-y-10 sm:grid-cols-2">
              {courses.map(({ id, slug, title, tamil, started, done, total, goOn }) => (
                <li key={id}>
                  <p className="font-song text-lac text-4xl leading-tight font-bold" lang="ta">
                    {tamil}
                  </p>
                  <h3>
                    <Link to="/courses/$slug" params={{ slug }} className="hover:underline">
                      {title}
                    </Link>
                  </h3>
                  <LessonsDone done={done} total={total} />
                  <p>
                    {goOn ? (
                      <Link to="/courses/$slug/$lessonId" params={{ slug, lessonId: goOn.id }}>
                        {started ? "Go on" : "Start"} with “{goOn.title}”
                      </Link>
                    ) : (
                      "All of it! Now sing it to somebody."
                    )}
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3">
              You have no course yet. <Link to="/courses">Try a free lesson</Link>
            </p>
          )}
        </section>

        <section className="grid gap-12 lg:grid-cols-2">
          <div>
            <h2>Homework</h2>
            <p className="mt-3">
              Send me a recording, and I answer. <Link to="/homework">Go to your homework</Link>
            </p>
          </div>
          <div>
            <h2>Membership</h2>
            <div className="mt-3">
              {membership ? (
                <MembershipState membership={membership} />
              ) : (
                <p>
                  You aren’t a member. <Link to="/membership">See what members get</Link>
                </p>
              )}
            </div>
          </div>
        </section>

        <p className="max-w-none">
          <a href="/you/details">Your name, your payments, and how to delete your account</a>
        </p>
      </div>
    </main>
  );
}

type Visit = Awaited<ReturnType<typeof openRoom>>["visits"][number];

function Visit({
  visit: { kind, id, title, who, starts, givesBack },
  onCancelled,
}: {
  visit: Visit;
  onCancelled: (said: string) => void;
}) {
  const { run, pending } = useAction(cancelVisit);
  return (
    <li className="flex flex-wrap items-start justify-between gap-x-8 gap-y-3 py-5">
      <p>
        <span className="font-song block text-3xl leading-tight font-bold">
          <Day at={starts} />, <Time at={starts} />
        </span>
        {title}, for {who}
      </p>
      <details>
        <summary className="list-none py-2 underline underline-offset-4 sm:text-right">
          Cancel
        </summary>
        <div className="panel max-w-sm">
          <p>
            {givesBack
              ? "You get back what you paid with, the money or your free class."
              : "It is less than 24 hours before, so nothing comes back."}
          </p>
          <button
            type="button"
            className="button mt-3"
            disabled={pending}
            onClick={async () => {
              const answer = await run({ kind, id });
              onCancelled(answer.ok ? answer.value : answer.message);
            }}
          >
            Cancel it
          </button>
        </div>
      </details>
    </li>
  );
}
