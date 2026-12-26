import { createFileRoute } from "@tanstack/react-router";
import { ActionForm, seoHead } from "pakshi/react";
import { useState } from "react";

import { buySeats } from "../actions";
import { Problem } from "../components/forms";
import { openConcert } from "../pages";

export const Route = createFileRoute("/concerts/$slug")({
  loader: ({ params }) => openConcert(params),
  head: ({ loaderData }) => seoHead(loaderData?.seo),
  component: Concert,
});

const MOST_TICKETS = 8;

function Concert() {
  const { slug, title, tamil, about, hall, address, when, over, price, left } =
    Route.useLoaderData();
  const [names, setNames] = useState([""]);
  const seats = names.map((name) => ({ name }));
  return (
    <main>
      <div className="bg-sun">
        <div className="page py-12">
          <h1>{title}</h1>
          <p className="font-song text-floor mt-2 text-4xl font-bold sm:text-5xl" lang="ta">
            {tamil}
          </p>
          <p className="mt-6 text-xl font-semibold">{when}</p>
          <p className="whitespace-pre-line">
            {hall}
            {"\n"}
            {address}
          </p>
        </div>
      </div>
      <div className="page mt-12 grid gap-12 lg:grid-cols-[3fr_2fr]">
        <p className="text-xl whitespace-pre-line">{about}</p>
        {over || !left ? (
          <p className="bg-wall self-start rounded-lg p-6 font-semibold">
            {over ? "It was wonderful. See you next year." : "Every seat is taken."}
          </p>
        ) : (
          <ActionForm
            action={buySeats}
            values={{ slug, seats }}
            className="bg-wall grid gap-4 self-start rounded-lg p-5"
          >
            {(form) => (
              <>
                <p>
                  <span className="font-song block text-3xl font-bold">{price} a seat</span>
                  {left} seats left
                </p>
                {names.map((name, index) => (
                  <label key={index} className="block">
                    <span className="font-semibold">Name on ticket {index + 1}</span>
                    <input
                      required
                      maxLength={80}
                      autoComplete={index ? "off" : "name"}
                      value={name}
                      onChange={({ target }) => setNames(names.with(index, target.value))}
                    />
                  </label>
                ))}
                <div className="flex flex-wrap gap-x-5">
                  {names.length < Math.min(MOST_TICKETS, left) && (
                    <button
                      type="button"
                      className="cursor-pointer py-1 underline underline-offset-4"
                      onClick={() => setNames([...names, ""])}
                    >
                      One more person
                    </button>
                  )}
                  {names.length > 1 && (
                    <button
                      type="button"
                      className="cursor-pointer py-1 underline underline-offset-4"
                      onClick={() => setNames(names.slice(0, -1))}
                    >
                      One less
                    </button>
                  )}
                </div>
                <label className="block">
                  <span className="font-semibold">Where I send the tickets</span>
                  <input {...form.field("email")} autoComplete="email" />
                </label>
                <Problem>{form.errors.email}</Problem>
                <button className="button" disabled={form.pending}>
                  Pay for {names.length === 1 ? "1 ticket" : `${names.length} tickets`}
                </button>
                <Problem>{form.refused?.message}</Problem>
              </>
            )}
          </ActionForm>
        )}
      </div>
    </main>
  );
}
