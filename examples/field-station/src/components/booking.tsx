import { Link } from "@tanstack/react-router";
import { ActionForm } from "pakshi/react";
import { useState } from "react";

import { between, count, nightsBetween } from "../dates";
import { type openStation, reserveBunks } from "../pages";
import { bunksPerStay, lastFortnight } from "../station";
import { BunkChart, ChartKey, type Plan } from "./bunk-chart";

type Station = Awaited<ReturnType<typeof openStation>>;

const groupSizes = Array.from({ length: bunksPerStay }, (_, i) => i + 1);

/** After sign-in the page opens at the top, away from the answer to the reservation. */
function bringIntoView(answer: HTMLElement | null) {
  answer?.scrollIntoView({ block: "nearest" });
}

export function Booking({
  nights,
  today,
  lastDay,
  volunteer,
  fortnight,
}: Pick<Station, "nights" | "today" | "lastDay" | "volunteer"> & { fortnight: number }) {
  const [changed, setChanged] = useState<Plan | null>(null);
  const [isExtending, setIsExtending] = useState(false);
  const first = nights.at(0)?.arrival ?? today;
  const last = nights.at(-1)?.departure ?? today;

  function forget() {
    setChanged(null);
    setIsExtending(false);
  }

  return (
    <ActionForm action={reserveBunks} onReset={forget}>
      {(form) => {
        const arrival = form.field("arrival");
        const departure = form.field("departure");
        const plan = changed ?? {
          arrival: arrival.defaultValue ?? "",
          departure: departure.defaultValue ?? "",
          bunks: Number(form.field("bunks").defaultValue ?? 1),
        };
        const length =
          plan.arrival && plan.departure ? nightsBetween(plan.arrival, plan.departure) : 0;

        function pick(night: Station["nights"][number]) {
          const continues = isExtending && night.arrival > plan.arrival;
          setChanged({
            ...plan,
            arrival: continues ? plan.arrival : night.arrival,
            departure: night.departure,
          });
          setIsExtending(!continues);
        }

        return (
          <>
            <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-6">
              <div>
                <h2 id="chart" className="lettering text-3xl sm:text-4xl">
                  Choose your nights
                </h2>
                <p className="text-line mt-2 max-w-[56ch]">
                  Press the first night you’ll sleep here, then the last. You leave the morning
                  after, and those bunks are free again that day.
                </p>
              </div>
              <fieldset>
                <legend className="mb-2">Bunks for your group</legend>
                <div className="flex">
                  {groupSizes.map((bunks) => (
                    <label key={bunks} className="group-size">
                      <input
                        {...form.option("bunks", String(bunks))}
                        type="radio"
                        className="sr-only"
                        defaultChecked={undefined}
                        checked={plan.bunks === bunks}
                        onChange={() => setChanged({ ...plan, bunks })}
                      />
                      {bunks}
                    </label>
                  ))}
                </div>
                {form.errors.bunks && <Problem>{form.errors.bunks}</Problem>}
              </fieldset>
            </div>

            <nav
              aria-label="Fortnights"
              className="mt-5 mb-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-2"
            >
              <p className="lettering text-xl">{between(first, last)}</p>
              <p className="flex gap-6">
                {fortnight > 0 && (
                  <Link
                    to="/"
                    search={fortnight > 1 ? { fortnight: fortnight - 1 } : {}}
                    resetScroll={false}
                    className="py-2"
                  >
                    Earlier nights
                  </Link>
                )}
                {fortnight < lastFortnight && (
                  <Link
                    to="/"
                    search={{ fortnight: fortnight + 1 }}
                    resetScroll={false}
                    className="py-2"
                  >
                    Later nights
                  </Link>
                )}
              </p>
            </nav>

            <BunkChart nights={nights} plan={plan} onPick={pick} />

            <div className="mt-6">
              <ChartKey />
            </div>

            <div className="mt-8 grid gap-x-6 gap-y-5 sm:grid-cols-2 lg:grid-cols-[13rem_13rem_1fr_auto] lg:items-end">
              <label>
                Arrive
                <input
                  {...arrival}
                  type="date"
                  min={today}
                  max={lastDay}
                  defaultValue={undefined}
                  value={plan.arrival}
                  onChange={(event) => setChanged({ ...plan, arrival: event.target.value })}
                />
                {form.errors.arrival && <Problem>{form.errors.arrival}</Problem>}
              </label>
              <label>
                Leave
                <input
                  {...departure}
                  type="date"
                  min={plan.arrival || today}
                  max={lastDay}
                  defaultValue={undefined}
                  value={plan.departure}
                  onChange={(event) => setChanged({ ...plan, departure: event.target.value })}
                />
                {form.errors.departure && <Problem>{form.errors.departure}</Problem>}
              </label>
              <output className="lettering text-pencil self-end text-2xl leading-tight sm:col-span-2 lg:col-span-1 lg:pb-2">
                {length > 0 && `${count(plan.bunks, "bunk")} for ${count(length, "night")}`}
                {form.done && !form.pending && (
                  <span ref={bringIntoView}>Your last reservation is on the chart.</span>
                )}
              </output>
              <button className="button sm:col-span-2 lg:col-span-1" disabled={form.pending}>
                {form.pending ? "Reserving…" : volunteer ? "Reserve bunks" : "Sign in and reserve"}
              </button>
            </div>
            {form.refused && <Problem>{form.refused.message}</Problem>}
            {!volunteer && (
              <p className="text-line mt-4 max-w-[60ch]">
                Accounts are for invited volunteers. Use the email address the station has for you.
                We keep your dates while you sign in.
              </p>
            )}
          </>
        );
      }}
    </ActionForm>
  );
}

export function Problem({ children }: { children: string }) {
  return (
    <span ref={bringIntoView} role="alert" className="text-short mt-2 block font-bold">
      {children}
    </span>
  );
}
