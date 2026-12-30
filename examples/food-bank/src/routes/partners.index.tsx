import { createFileRoute, Link } from "@tanstack/react-router";
import { currentOption } from "pakshi/react";

import { showDay } from "../calendar";
import { openPartner } from "../functions/partners";
import { statuses, waiting, type Status } from "../rules";

export const Route = createFileRoute("/partners/")({
  loader: () => openPartner(),
  component: Partner,
});

type Sent = Awaited<ReturnType<typeof openPartner>>["sent"][number];

const news: Record<Status, (sent: Sent) => string> = {
  "Needs a yes": () => "We are checking it. You read the answer here.",
  "To pack": () => "Planned",
  Packed: ({ delivery }) => (delivery ? "Packed, on its way that day" : "Packed, ready to collect"),
  "Handed over": ({ delivery }) => (delivery ? "Delivered" : "Collected"),
  "Nobody home": () => "Nobody was home. We call them to find another day.",
  "Didn't come": () => "They didn’t come. Please ask them to call us.",
  Cancelled: ({ answer }) => `Cancelled: ${answer}`,
};

function Partner() {
  const { partner, today, sent } = Route.useLoaderData();
  const { coming = [], earlier = [] } = Object.groupBy(sent, ({ day }) =>
    day >= today ? "coming" : "earlier",
  );
  return (
    <>
      <h1 className="text-5xl sm:text-6xl">{partner}</h1>
      <p className="mt-6">
        <Link to="/partners/new" className="action w-full text-xl sm:w-auto">
          Send a family
        </Link>
      </p>
      {sent.length === 0 && (
        <p className="mt-8">
          The families you send appear here, with what happened to their parcels.
        </p>
      )}
      <Families title="Coming up" sent={coming.toReversed()} />
      <Families title="Earlier" sent={earlier} />
    </>
  );
}

const steps: Status[] = [waiting, "To pack", "Packed", "Handed over"];

function Progress({ parcel }: { parcel: Sent }) {
  const status = currentOption(statuses, parcel.status);
  if (!status) return parcel.status;
  return (
    <>
      <Steps status={status} />
      {news[status](parcel)}
    </>
  );
}

function Steps({ status }: { status: Status }) {
  const done = steps.indexOf(status);
  if (done < 0) return null;
  return (
    <svg aria-hidden viewBox="0 0 70 24" className="w-16 shrink-0">
      {steps.slice(1).map((step, index) => (
        <rect
          key={step}
          x={index * 24 + 1}
          y="2"
          width="20"
          height="20"
          rx="2"
          strokeWidth="2"
          strokeDasharray={index < done ? undefined : "4 3"}
          className={index < done ? "fill-pea stroke-pea" : "stroke-plum fill-none"}
        />
      ))}
    </svg>
  );
}

function Families({ title, sent }: { title: string; sent: Sent[] }) {
  if (!sent.length) return null;
  return (
    <section className="mt-10">
      <h2 className="text-3xl">{title}</h2>
      <ul className="divide-foil border-ink mt-3 divide-y-2 border-t-4">
        {sent.map((one) => (
          <li key={one.id} className="flex flex-wrap items-center gap-x-5 gap-y-1 py-4">
            <span className="flex-1 text-xl font-extrabold">{one.name}</span>
            <span>{showDay(one.day)}</span>
            <span className="flex basis-full items-center gap-3 sm:basis-80">
              <Progress parcel={one} />
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
