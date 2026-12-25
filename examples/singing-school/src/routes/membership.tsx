import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useActionState } from "react";

import { join } from "../actions";
import { Problem } from "../components/forms";
import { MembershipState } from "../components/MembershipState";
import { openMembership } from "../pages";

export const Route = createFileRoute("/membership")({
  loader: () => openMembership(),
  head: () => ({ meta: [{ title: "Membership | Asha’s Music Room" }] }),
  component: Membership,
});

const list = new Intl.ListFormat("en-GB");

function Membership() {
  const { month, year, freeAMonth, daysToChange, recentCourses, membership } =
    Route.useLoaderData();
  const start = useServerFn(join);
  const [problem, joinBy, joining] = useActionState(
    (_: string | undefined, every: "month" | "year") => start({ data: { every } }),
    undefined,
  );
  const plans = [
    { every: "month", ...month, about: "Stay as long as you like, and stop when you like." },
    { every: "year", ...year, about: "For those who already know that they can’t stop." },
  ] as const;
  const current = membership?.plan;
  return (
    <main className="page py-12">
      <h1>Have a key to the room</h1>
      <p className="mt-5 text-xl">
        Members open every course, the old ones and the ones I haven’t recorded yet. They also come
        to {freeAMonth} group classes a month for free.
      </p>
      {membership && (
        <div className="bg-wall mt-8 max-w-prose rounded-lg p-6">
          <MembershipState membership={membership} />
        </div>
      )}
      <ul className="border-ink/20 divide-ink/20 mt-10 grid border-y max-sm:divide-y sm:grid-cols-2 sm:divide-x">
        {plans.map(({ every, price, first, about }) => (
          <li key={every} className="grid content-start gap-2 py-7 sm:first:pr-10 sm:last:pl-10">
            <h2>By the {every}</h2>
            <p className="font-song text-floor text-4xl font-bold">{price}</p>
            {first && !membership && (
              <p className="font-semibold">
                Your first {every} costs {first}.
              </p>
            )}
            <p>{about}</p>
            {current?.every === every && !current.stopped ? (
              <p className="mt-3 font-semibold">This is what you have.</p>
            ) : (
              <form action={() => joinBy(every)}>
                <button className="button mt-3" disabled={joining}>
                  {current ? `Change to the ${every}` : `Join by the ${every}`}
                </button>
              </form>
            )}
          </li>
        ))}
      </ul>
      <Problem>{problem}</Problem>
      <section className="mt-12 grid gap-x-12 gap-y-6 lg:grid-cols-2">
        <div>
          <h3>Did you just buy a course?</h3>
          <p className="mt-2">
            {recentCourses.length > 0 && !membership
              ? `You bought ${list.format(recentCourses)} a few days ago. Join now, and that money comes off your first payment. `
              : `If you bought one in the last ${daysToChange} days, that money comes off your first payment when you join. `}
            The course stays yours, also when you stop.
          </p>
        </div>
        <div>
          <h3>Changing and stopping</h3>
          <p className="mt-2">
            From the month to the year, you pay only what is missing. From the year to the month,
            the change comes when your year is over. If you stop, everything stays open until the
            end of what you have paid for. <Link to="/promises">What I promise you</Link>
          </p>
        </div>
      </section>
    </main>
  );
}
