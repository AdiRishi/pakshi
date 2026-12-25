import { createFileRoute, Link } from "@tanstack/react-router";
import { seoHead } from "pakshi/react";

import { showDay } from "../calendar";
import { Bay } from "../components/shelf";
import { SiteFrame } from "../components/site-frame";
import { openHome } from "../functions/public";

export const Route = createFileRoute("/")({
  loader: () => openHome(),
  head: ({ loaderData }) => seoHead(loaderData?.info.seo),
  component: Home,
});

const list = new Intl.ListFormat("en-GB");
const shelvesShown = 8;

/** As it reads in a sentence: "Nappies, size 4" is "nappies", and "UHT milk" stays as it is. */
const shortName = (name: string) =>
  (name.split(",")[0] ?? name).replace(/^[A-Z](?=[a-z])/, (letter) => letter.toLowerCase());

/** Two sizes of one food are one name. */
const nameAll = (foods: { name: string }[]) => [
  ...new Set(foods.map(({ name }) => shortName(name))),
];

function Home() {
  const { info, today, nextOpen, needs } = Route.useLoaderData();
  const most = nameAll(needs).slice(0, 3);
  const others = nameAll(needs.slice(shelvesShown));
  return (
    <SiteFrame info={info}>
      {info.notice && <p className="tag px-4 py-3 text-center text-2xl">{info.notice}</p>}
      <section className="mx-auto max-w-6xl px-4 pt-8 pb-10 sm:pt-14">
        <h1 className="max-w-5xl text-6xl sm:text-8xl">
          {most.length
            ? `This week we are short of ${list.format(most)}`
            : "Our shelves are full this week. Thank you"}
        </h1>
        <p className="mt-6 max-w-xl text-xl">
          {nextOpen &&
            (nextOpen === today
              ? `Bring it today, ${info.hours}.`
              : `Bring it on ${showDay(nextOpen)}, ${info.hours}.`)}{" "}
          All of it goes to households in the valley.
        </p>
      </section>

      {needs.length > 0 && (
        <section aria-labelledby="needs" className="bg-river">
          <h2 id="needs" className="sr-only">
            What we need this week
          </h2>
          <ul className="border-ink bg-ink mx-auto grid max-w-6xl grid-cols-2 gap-x-2 border-x-8 lg:grid-cols-4">
            {needs.slice(0, shelvesShown).map(({ id, ...bay }) => (
              <Bay key={id} {...bay} />
            ))}
          </ul>
        </section>
      )}
      {needs.length > 0 && (
        <p className="text-river mx-auto max-w-6xl px-4 pt-4">
          A dashed outline is a gap on our shelf. The numbers come from the warehouse.
          {others.length > 0 && ` We also need ${list.format(others)}.`}
        </p>
      )}

      <div className="mx-auto mt-16 grid max-w-6xl gap-14 px-4 md:grid-cols-2">
        <section>
          <h2 className="text-5xl">When we are open</h2>
          <p className="mt-4 text-2xl font-bold">
            {list.format(info.openDays)}, {info.hours}
          </p>
          <address className="mt-3 whitespace-pre-line not-italic">{info.address}</address>
          <p className="mt-6">
            <Link to="/help" className="action">
              How to help
            </Link>
          </p>
        </section>
        <section>
          <h2 className="text-5xl">If you need food</h2>
          <p className="mt-4">
            Talk to your child’s school, your doctor or the council. They send us a short form, and
            we pack a parcel for your household. You choose a day to collect it, or we bring it to
            you.
          </p>
          <p className="mt-3">
            You don’t know whom to ask? Call us on{" "}
            <a
              href={`tel:${info.phone.replaceAll(" ", "")}`}
              className="font-bold underline underline-offset-4"
            >
              {info.phone}
            </a>
            , and we help you find somebody.
          </p>
        </section>
      </div>
    </SiteFrame>
  );
}
