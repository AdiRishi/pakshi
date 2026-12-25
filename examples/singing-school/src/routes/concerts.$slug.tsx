import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { seoHead } from "pakshi/react";
import { useActionState, useState } from "react";

import { buySeats } from "../actions";
import { Problem } from "../components/forms";
import { openConcert } from "../pages";

export const Route = createFileRoute("/concerts/$slug")({
  loader: ({ params }) => openConcert({ data: params }),
  head: ({ loaderData }) => seoHead(loaderData?.seo),
  component: Concert,
});

const MOST_TICKETS = 8;

function Concert() {
  const { slug, title, tamil, about, hall, address, when, over, price, left } =
    Route.useLoaderData();
  const [count, setCount] = useState(1);
  const pay = useServerFn(buySeats);
  const [problem, start, paying] = useActionState(
    (_: string | undefined, data: FormData) => pay({ data }),
    undefined,
  );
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
          <form action={start} className="bg-wall grid gap-4 self-start rounded-lg p-5">
            <input type="hidden" name="slug" value={slug} />
            <p>
              <span className="font-song block text-3xl font-bold">{price} a seat</span>
              {left} seats left
            </p>
            {Array.from({ length: count }, (_, index) => (
              <label key={index} className="block">
                <span className="font-semibold">Name on ticket {index + 1}</span>
                <input name="name" required maxLength={80} autoComplete={index ? "off" : "name"} />
              </label>
            ))}
            <div className="flex flex-wrap gap-x-5">
              {count < Math.min(MOST_TICKETS, left) && (
                <button
                  type="button"
                  className="cursor-pointer py-1 underline underline-offset-4"
                  onClick={() => setCount(count + 1)}
                >
                  One more person
                </button>
              )}
              {count > 1 && (
                <button
                  type="button"
                  className="cursor-pointer py-1 underline underline-offset-4"
                  onClick={() => setCount(count - 1)}
                >
                  One less
                </button>
              )}
            </div>
            <label className="block">
              <span className="font-semibold">Where I send the tickets</span>
              <input name="email" type="email" required autoComplete="email" />
            </label>
            <button className="button" disabled={paying}>
              Pay for {count === 1 ? "1 ticket" : `${count} tickets`}
            </button>
            <Problem>{problem}</Problem>
          </form>
        )}
      </div>
    </main>
  );
}
