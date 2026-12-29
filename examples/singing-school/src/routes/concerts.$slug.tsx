import { createFileRoute } from "@tanstack/react-router";
import { ActionForm } from "pakshi/react";
import { useState } from "react";

import { buySeats } from "../actions";
import { Problem } from "../components/forms";
import { openConcert } from "../pages";

export const Route = createFileRoute("/concerts/$slug")({
  loader: ({ params }) => openConcert(params),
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
      <div className="bg-night text-jasmine hem">
        <div className="page grid items-center gap-x-16 pt-8 pb-14 lg:grid-cols-[3fr_2fr]">
          <div>
            <p
              className="font-song text-mango text-5xl leading-tight font-bold sm:text-7xl"
              lang="ta"
            >
              {tamil}
            </p>
            <h1 className="mt-3 text-4xl! sm:text-5xl!">{title}</h1>
            <p className="mt-8 text-2xl font-semibold">{when}</p>
            <p className="text-xl whitespace-pre-line">
              {hall}
              {"\n"}
              {address}
            </p>
          </div>
          <img src="/kolam.svg" alt="" className="w-full max-w-md max-lg:mx-auto max-lg:mt-10" />
        </div>
      </div>
      <div className="page mt-12 grid gap-12 lg:grid-cols-[3fr_2fr]">
        <p className="text-xl whitespace-pre-line">{about}</p>
        {over || !left ? (
          <p className="panel self-start font-semibold">
            {over ? "It was wonderful. See you next year." : "Every seat is taken."}
          </p>
        ) : (
          <ActionForm
            action={buySeats}
            values={{ slug, seats }}
            className="panel grid gap-4 self-start"
          >
            {(form) => (
              <>
                <p>
                  <span className="font-song text-lac block text-4xl leading-tight font-bold">
                    {price} a seat
                  </span>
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
