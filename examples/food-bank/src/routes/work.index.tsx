import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, type ReactNode } from "react";

import { showDay } from "../calendar";
import { Problem } from "../components/fields";
import { useTask } from "../components/use-task";
import { markOutcome, openToday } from "../functions/work";
import { collects } from "../rules";

export const Route = createFileRoute("/work/")({ loader: () => openToday(), component: Today });

type Parcel = Awaited<ReturnType<typeof openToday>>["parcels"][number];

const refreshEvery = 20_000;

function Today() {
  const { today, parcels } = Route.useLoaderData();
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => {
      // Without a connection the list stays as it is until the next try.
      router.invalidate().catch(() => {});
    }, refreshEvery);
    return () => clearInterval(timer);
  }, [router]);

  const toPack = parcels.filter(({ status }) => status === "To pack");
  const ready = parcels.filter(({ status, by }) => status === "Packed" && by === collects);
  const loaded = parcels.filter(({ status, by }) => status === "Packed" && by !== collects);
  const done = parcels.length - toPack.length - ready.length - loaded.length;

  return (
    <>
      <h1 className="text-5xl">{showDay(today)}</h1>
      {parcels.length === 0 && <p className="mt-4">No parcels today.</p>}
      <Parcels title={`To pack: ${toPack.length}`} parcels={toPack}>
        {({ id, name, by, people }) => (
          <Link
            to="/work/parcel/$id"
            params={{ id }}
            className="bg-mist hover:bg-tin flex min-h-16 items-center justify-between gap-4 rounded-md px-4 py-3"
          >
            <span className="text-xl font-bold">{name}</span>
            <span className="text-right">
              {people} {people === 1 ? "person" : "people"}
              <span className="tag ml-3 px-2 py-1 text-xl">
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
        <p className="text-river mt-10">
          {loaded.length} packed for the vans, {done} finished.
        </p>
      )}
    </>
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
  const mark = useServerFn(markOutcome);
  const { run, busy, problem } = useTask();
  return (
    <div className="border-tin rounded-md border-2 p-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          to="/work/parcel/$id"
          params={{ id }}
          className="py-2 text-xl font-bold underline-offset-4 hover:underline"
        >
          {name}
        </Link>
        <span className="flex gap-2">
          <button
            disabled={busy}
            className="quiet"
            onClick={() => run(() => mark({ data: { id, status: "Didn't come" } }))}
          >
            Didn’t come
          </button>
          <button
            disabled={busy}
            className="action"
            onClick={() => run(() => mark({ data: { id, status: "Handed over" } }))}
          >
            Handed over
          </button>
        </span>
      </div>
      <Problem>{problem}</Problem>
    </div>
  );
}
