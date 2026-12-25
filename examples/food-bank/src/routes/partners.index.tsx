import { createFileRoute, Link } from "@tanstack/react-router";

import { showDay } from "../calendar";
import { openPartner } from "../functions/partners";
import type { Status } from "../rules";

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
      <h1 className="text-5xl">{partner}</h1>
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

function Families({ title, sent }: { title: string; sent: Sent[] }) {
  if (!sent.length) return null;
  return (
    <section className="mt-10">
      <h2 className="text-3xl">{title}</h2>
      <ul className="divide-tin border-tin mt-2 divide-y-2 border-y-2">
        {sent.map((one) => (
          <li key={one.id} className="grid gap-x-4 py-3 sm:grid-cols-[1fr_8rem_1.4fr]">
            <span className="font-bold">{one.name}</span>
            <span>{showDay(one.day)}</span>
            <span className="text-river">{news[one.status](one)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
