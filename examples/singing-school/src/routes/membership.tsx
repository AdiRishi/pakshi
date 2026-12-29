import { createFileRoute, Link } from "@tanstack/react-router";
import { useAction } from "pakshi/react";

import { join } from "../actions";
import { Entrance } from "../components/Entrance";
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
  const joining = useAction(join);
  const plans = [
    { every: "month", ...month, about: "Stay as long as you like, and stop when you like." },
    { every: "year", ...year, about: "For those who already know that they can’t stop." },
  ] as const;
  const current = membership?.plan;
  return (
    <main>
      <Entrance title="Have a key to the room" picture="key">
        <p>
          Members open every course, the old ones and the ones I haven’t recorded yet. They also
          come to {freeAMonth} group classes a month for free.
        </p>
      </Entrance>
      <div className="page py-12">
        {membership && (
          <div className="panel mb-10 max-w-prose">
            <MembershipState membership={membership} />
          </div>
        )}
        <ul className="grid gap-6 lg:grid-cols-2">
          {plans.map(({ every, price, first, about }) => (
            <li
              key={every}
              className="silk last:text-jasmine grid content-start justify-items-start gap-2 py-9 pr-6 last:[--body:var(--color-leaf)] last:[--border:var(--color-lotus)]"
            >
              <h2>By the {every}</h2>
              <p className="font-song text-6xl leading-none font-bold tracking-tight">{price}</p>
              {first && !membership && (
                <p className="font-semibold">
                  Your first {every} costs {first}.
                </p>
              )}
              <p>{about}</p>
              {current?.every === every && current.renewal !== "off" ? (
                <p className="mt-3 font-semibold">This is what you have.</p>
              ) : (
                <button
                  type="button"
                  className={`button mt-4 ${every === "year" ? "button-mango" : ""}`}
                  disabled={joining.pending}
                  onClick={() => joining.run({ every })}
                >
                  {current ? `Change to the ${every}` : `Join by the ${every}`}
                </button>
              )}
            </li>
          ))}
        </ul>
        <Problem>{joining.refused?.message}</Problem>
        <section className="mt-14 grid gap-x-16 gap-y-8 lg:grid-cols-2">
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
      </div>
    </main>
  );
}
