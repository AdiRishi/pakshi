import { createFileRoute } from "@tanstack/react-router";

import { openTicket } from "../pages";

export const Route = createFileRoute("/tickets/$token")({
  loader: ({ params }) => openTicket(params),
  head: () => ({
    meta: [{ title: "Your ticket | Asha’s Music Room" }, { name: "robots", content: "noindex" }],
  }),
  component: Ticket,
});

function Ticket() {
  const { name, number, arrived, concert } = Route.useLoaderData();
  return (
    <main className="page py-12">
      <article className="silk mx-auto max-w-xl py-8 pr-6">
        <p className="font-song text-lac text-4xl leading-tight font-bold" lang="ta">
          {concert.tamil}
        </p>
        <h1 className="text-3xl!">{concert.title}</h1>
        <p className="mt-6">Ticket for</p>
        <p className="font-song text-4xl font-bold">{name}</p>
        <p className="mt-6 font-semibold">{concert.when}</p>
        <p className="whitespace-pre-line">
          {concert.hall}
          {"\n"}
          {concert.address}
        </p>
        <p className="border-ink/50 mt-6 border-t-2 border-dashed pt-4">
          Number {number}
          {arrived && ", used at the door"}
        </p>
      </article>
    </main>
  );
}
