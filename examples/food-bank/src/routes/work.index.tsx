import { createFileRoute, Link } from "@tanstack/react-router";
import { useAction, useFreshPage } from "pakshi/react";
import type { ReactNode } from "react";

import { showDay } from "../calendar";
import { Problem } from "../components/fields";
import { giveUpShift, markOutcome, openToday, reserveShift } from "../functions/work";
import { collects } from "../rules";

export const Route = createFileRoute("/work/")({ loader: () => openToday(), component: Today });

type Parcel = Awaited<ReturnType<typeof openToday>>["parcels"][number];

function Today() {
  const { today, parcels, shifts } = Route.useLoaderData();
  const { isOld } = useFreshPage({ seconds: 20 });

  const toPack = parcels.filter(({ status }) => status === "To pack");
  const ready = parcels.filter(({ status, by }) => status === "Packed" && by === collects);
  const loaded = parcels.filter(({ status, by }) => status === "Packed" && by !== collects);
  const done = parcels.length - toPack.length - ready.length - loaded.length;

  return (
    <>
      <h1 className="text-5xl sm:text-6xl">{showDay(today)}</h1>
      {isOld && (
        <output className="mt-4 block">
          This list is from before, because there is no connection. We try again by ourselves.
        </output>
      )}
      {parcels.length === 0 && <p className="mt-4">No parcels today.</p>}
      <Parcels title={`To pack: ${toPack.length}`} parcels={toPack}>
        {({ id, name, by, people }) => (
          <Link
            to="/work/parcel/$id"
            params={{ id }}
            className="border-ink hover:bg-mist flex min-h-20 items-stretch overflow-hidden rounded-lg border-2"
          >
            <span className="bg-custard font-tag grid w-20 shrink-0 content-center text-center leading-none font-extrabold">
              <span className="text-4xl">{people}</span> {people === 1 ? "person" : "people"}
            </span>
            <span className="flex flex-1 flex-wrap items-center justify-between gap-x-4 px-4 py-3">
              <span className="text-2xl font-extrabold">{name}</span>
              <span
                className={`font-tag rounded-xs px-2.5 py-1 text-xl font-extrabold ${by === collects ? "bg-sky" : "bg-pea text-white"}`}
              >
                {by === collects ? "Collects" : by}
              </span>
            </span>
          </Link>
        )}
      </Parcels>
      <Parcels title={`Ready to collect: ${ready.length}`} parcels={ready}>
        {(parcel) => <Ready parcel={parcel} />}
      </Parcels>
      {(loaded.length > 0 || done > 0) && (
        <p className="text-plum mt-8">
          {loaded.length} packed for the vans, {done} finished.
        </p>
      )}
      {shifts.length > 0 && (
        <section className="mt-8">
          <h2 className="text-3xl">Volunteer shifts</h2>
          <ul className="mt-3 grid gap-2">
            {shifts.map((shift) => (
              <Shift key={shift.id} shift={shift} />
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function Shift({ shift }: { shift: Awaited<ReturnType<typeof openToday>>["shifts"][number] }) {
  const { id, name, time, starts, left, booking } = shift;
  const reserve = useAction(reserveShift);
  const release = useAction(giveUpShift);
  return (
    <li className="border-ink rounded-lg border-2 p-3 pl-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-xl font-extrabold">
          {time} {name}
        </span>
        {booking ? (
          <>
            <span className="tag px-2 py-1 text-xl">
              {booking.present ? "Present" : "Reserved"}
            </span>
            {!booking.present && (
              <button
                disabled={release.pending}
                className="quiet"
                onClick={() => release.run({ id: booking.id })}
              >
                Give up my place
              </button>
            )}
          </>
        ) : left === 0 ? (
          <span>Full</span>
        ) : (
          <>
            <span>
              {left} {left === 1 ? "place" : "places"} left
            </span>
            <button
              disabled={reserve.pending}
              className="action"
              onClick={() => reserve.run({ shiftId: id, starts })}
            >
              Reserve a place
            </button>
          </>
        )}
      </div>
      <Problem>{booking ? release.refused?.message : reserve.refused?.message}</Problem>
    </li>
  );
}

function Parcels({
  title,
  parcels,
  children,
}: {
  title: string;
  parcels: Parcel[];
  children: (parcel: Parcel) => ReactNode;
}) {
  if (!parcels.length) return null;
  return (
    <section className="mt-8">
      <h2 className="text-3xl">{title}</h2>
      <ul className="mt-3 grid gap-2">
        {parcels.map((parcel) => (
          <li key={parcel.id}>{children(parcel)}</li>
        ))}
      </ul>
    </section>
  );
}

function Ready({ parcel: { id, name } }: { parcel: Parcel }) {
  const { run: mark, pending, refused } = useAction(markOutcome);
  return (
    <div className="border-ink rounded-lg border-2 p-3 pl-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          to="/work/parcel/$id"
          params={{ id }}
          className="py-2 text-2xl font-extrabold underline-offset-4 hover:underline"
        >
          {name}
        </Link>
        <span className="flex gap-2">
          <button
            disabled={pending}
            className="quiet"
            onClick={() => mark({ id, status: "Didn't come" })}
          >
            Didn’t come
          </button>
          <button
            disabled={pending}
            className="action"
            onClick={() => mark({ id, status: "Handed over" })}
          >
            Handed over
          </button>
        </span>
      </div>
      <Problem>{refused?.message}</Problem>
    </div>
  );
}
