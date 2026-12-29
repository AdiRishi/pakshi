import { createFileRoute } from "@tanstack/react-router";
import { useAction } from "pakshi/react";

import { showDay } from "../calendar";
import { Problem } from "../components/fields";
import { Load } from "../components/figures";
import { markOutcome, openVan } from "../functions/work";

export const Route = createFileRoute("/work/van/$number")({
  loader: ({ params }) => openVan(params),
  component: Van,
});

type Stop = Awaited<ReturnType<typeof openVan>>["stops"][number];

function Van() {
  const { van, today, stops } = Route.useLoaderData();
  const open = stops.filter(({ status }) => status === "To pack" || status === "Packed");
  const done = stops.filter((stop) => !open.includes(stop));
  return (
    <>
      <h1 className="text-5xl sm:text-6xl">
        {van}, <span className="inline-block">{showDay(today)}</span>
      </h1>
      <p className="mt-2 text-xl">
        {stops.length === 0
          ? "No deliveries today."
          : `${open.length} of ${stops.length} still to deliver`}
      </p>
      <div className="border-ink mt-5 border-b-4">
        <Load
          packed={open.filter(({ status }) => status === "Packed").length}
          toPack={open.filter(({ status }) => status === "To pack").length}
        />
      </div>
      <ul className="mt-6 grid gap-4">
        {[...open, ...done].map((stop) => (
          <li key={stop.id}>
            <StopCard stop={stop} />
          </li>
        ))}
      </ul>
    </>
  );
}

function StopCard({ stop: { id, name, phone, address, postcode, note, status } }: { stop: Stop }) {
  const { run, pending, refused } = useAction(markOutcome);
  const say = (status: "Handed over" | "Nobody home" | "Packed") => run({ id, status });

  if (status !== "Packed" && status !== "To pack")
    return (
      <div className="bg-mist flex flex-wrap items-center justify-between gap-2 rounded-lg px-4 py-2">
        <span>
          <span className="font-bold">{name}</span>,{" "}
          {status === "Handed over" ? "delivered" : status.toLowerCase()}
        </span>
        <button disabled={pending} className="link py-2" onClick={() => say("Packed")}>
          Undo
        </button>
        <Problem>{refused?.message}</Problem>
      </div>
    );
  return (
    <article className="border-ink rounded-lg border-2 p-4">
      <h2 className="text-3xl">{name}</h2>
      {/* Only the postcode goes to the map, so that nobody else learns who gets food. */}
      <a
        href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(postcode)}`}
        target="_blank"
        rel="noreferrer"
        className="link mt-1 block py-1 text-xl whitespace-pre-line"
      >
        {address}, <span className="whitespace-nowrap">{postcode}</span>
      </a>
      {note && <p className="bg-blush mt-3 rounded-lg px-4 py-3 whitespace-pre-line">{note}</p>}
      <a href={`tel:${phone}`} className="quiet mt-3 w-full">
        Call {phone}
      </a>
      {status === "To pack" ? (
        <p className="tag mt-3 px-3 py-2 text-2xl">Not packed yet</p>
      ) : (
        <div className="mt-3 flex gap-3 *:grow">
          <button disabled={pending} className="quiet" onClick={() => say("Nobody home")}>
            Nobody home
          </button>
          <button disabled={pending} className="action" onClick={() => say("Handed over")}>
            Delivered
          </button>
        </div>
      )}
      <Problem>{refused?.message}</Problem>
    </article>
  );
}
