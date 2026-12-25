import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";

import { showDay } from "../calendar";
import { Problem } from "../components/fields";
import { useTask } from "../components/use-task";
import { markOutcome, openVan } from "../functions/work";

export const Route = createFileRoute("/work/van/$number")({
  loader: ({ params }) => openVan({ data: params }),
  component: Van,
});

type Stop = Awaited<ReturnType<typeof openVan>>["stops"][number];

function Van() {
  const { van, today, stops } = Route.useLoaderData();
  const open = stops.filter(({ status }) => status === "To pack" || status === "Packed");
  const done = stops.filter((stop) => !open.includes(stop));
  return (
    <>
      <h1 className="text-5xl">
        {van}, {showDay(today)}
      </h1>
      <p className="mt-2 text-xl">
        {stops.length === 0
          ? "No deliveries today."
          : `${open.length} of ${stops.length} still to deliver`}
      </p>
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
  const mark = useServerFn(markOutcome);
  const { run, busy, problem } = useTask();
  const say = (status: "Handed over" | "Nobody home" | "Packed") =>
    run(() => mark({ data: { id, status } }));

  if (status !== "Packed" && status !== "To pack")
    return (
      <div className="bg-mist flex flex-wrap items-center justify-between gap-2 rounded-md px-4 py-2">
        <span>
          <span className="font-bold">{name}</span>,{" "}
          {status === "Handed over" ? "delivered" : status.toLowerCase()}
        </span>
        <button
          disabled={busy}
          className="py-2 underline underline-offset-4"
          onClick={() => say("Packed")}
        >
          Undo
        </button>
        <Problem>{problem}</Problem>
      </div>
    );
  return (
    <article className="border-tin rounded-md border-2 p-4">
      <h2 className="text-3xl">{name}</h2>
      {/* Only the postcode goes to the map, so that nobody else learns who gets food. */}
      <a
        href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(postcode)}`}
        target="_blank"
        rel="noreferrer"
        className="mt-1 block py-1 text-xl whitespace-pre-line underline underline-offset-4"
      >
        {address}, {postcode}
      </a>
      {note && <p className="border-berry mt-2 border-l-4 pl-4 whitespace-pre-line">{note}</p>}
      <a href={`tel:${phone}`} className="quiet mt-3 w-full">
        Call {phone}
      </a>
      {status === "To pack" ? (
        <p className="tag mt-3 px-3 py-2 text-xl">Not packed yet</p>
      ) : (
        <div className="mt-3 grid grid-cols-2 gap-3">
          <button disabled={busy} className="quiet" onClick={() => say("Nobody home")}>
            Nobody home
          </button>
          <button disabled={busy} className="action" onClick={() => say("Handed over")}>
            Delivered
          </button>
        </div>
      )}
      <Problem>{problem}</Problem>
    </article>
  );
}
