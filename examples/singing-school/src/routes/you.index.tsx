import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState, useTransition } from "react";
import { z } from "zod";

import { cancelVisit, chooseInRoom } from "../actions";
import { MembershipState } from "../components/MembershipState";
import { Day, Time, WhoseTime } from "../components/time";
import { openRoom } from "../pages";

export const Route = createFileRoute("/you/")({
  validateSearch: z.object({ payment: z.string().optional() }),
  loaderDeps: ({ search }) => search,
  loader: ({ deps }) => openRoom({ data: deps }),
  head: () => ({ meta: [{ title: "Your room | Asha’s Music Room" }] }),
  component: Room,
});

function Room() {
  const { name, waitsFor, visits, courses, membership, wantsLetters } = Route.useLoaderData();
  const router = useRouter();
  const choose = useServerFn(chooseInRoom);
  const [choosing, startChoosing] = useTransition();
  const [said, setSaid] = useState<string>();
  return (
    <main className="page grid gap-14 py-12">
      <h1>{name ? `Good morning, ${name}` : "Good morning"}</h1>
      {waitsFor && (
        <output className="bg-sun/60 border-brass block border-l-4 px-3 py-2 font-medium">
          Your payment for “{waitsFor}” is on its way. As soon as your bank confirms it, you get an
          email.
        </output>
      )}

      <section>
        <h2>When we meet</h2>
        {said && (
          <output className="bg-sun/60 border-brass mt-3 block border-l-4 px-3 py-2 font-medium">
            {said}
          </output>
        )}
        {visits[0] ? (
          <>
            <ul className="border-ink/20 divide-ink/20 mt-4 divide-y border-y">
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

      <section>
        <h2>Your courses</h2>
        {courses.length ? (
          <ul className="mt-4 grid gap-x-12 gap-y-8 sm:grid-cols-2">
            {courses.map(({ id, slug, title, tamil, done, total, goOn }) => (
              <li key={id}>
                <p className="font-song text-floor text-2xl font-bold" lang="ta">
                  {tamil}
                </p>
                <h3>
                  <Link to="/courses/$slug" params={{ slug }} className="hover:underline">
                    {title}
                  </Link>
                </h3>
                <progress className="accent-floor mt-2 h-3 w-full" value={done} max={total} />
                <p>
                  {done} of {total} lessons done.{" "}
                  {goOn ? (
                    <Link to="/courses/$slug/$lessonId" params={{ slug, lessonId: goOn.id }}>
                      Go on with “{goOn.title}”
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

      <section className="border-ink/20 grid gap-4 border-t pt-8">
        <label className="flex items-baseline gap-3">
          <input
            type="checkbox"
            className="accent-floor size-5 translate-y-0.5"
            checked={wantsLetters}
            disabled={choosing}
            onChange={({ currentTarget: { checked } }) =>
              startChoosing(async () => {
                await choose({ data: { wantsLetters: checked } });
                await router.invalidate();
              })
            }
          />
          Send me your letters now and then
        </label>
        <p>
          <a href="/you/details">Your name, your payments, and how to delete your account</a>
        </p>
      </section>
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
  const router = useRouter();
  const cancel = useServerFn(cancelVisit);
  const [cancelling, startCancelling] = useTransition();
  return (
    <li className="flex flex-wrap items-start justify-between gap-x-8 gap-y-3 py-5">
      <p>
        <span className="font-song block text-2xl font-semibold">
          <Day at={starts} />, <Time at={starts} />
        </span>
        {title}, for {who}
      </p>
      <details className="group">
        <summary className="list-none py-2 underline underline-offset-4 group-open:hidden">
          Cancel
        </summary>
        <div className="bg-wall max-w-sm rounded-lg p-4">
          <p>
            {givesBack
              ? "You get back what you paid with, the money or your free class."
              : "It is less than 24 hours before, so nothing comes back."}
          </p>
          <button
            type="button"
            className="button mt-3"
            disabled={cancelling}
            onClick={() =>
              startCancelling(async () => {
                onCancelled(await cancel({ data: { kind, id } }));
                await router.invalidate();
              })
            }
          >
            Cancel it
          </button>
        </div>
      </details>
    </li>
  );
}
