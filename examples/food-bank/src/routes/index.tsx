import { createFileRoute, Link } from "@tanstack/react-router";

import { showDay } from "../calendar";
import { Doors } from "../components/figures";
import { Shelves } from "../components/pack";
import { Phone, SiteFrame } from "../components/site-frame";
import { openHome } from "../functions/public";

export const Route = createFileRoute("/")({
  loader: () => openHome(),
  component: Home,
});

const list = new Intl.ListFormat("en-GB");
const shelvesShown = 7;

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
      {info.notice && (
        <p className="bg-ink px-4 py-3 text-center font-bold text-white">{info.notice}</p>
      )}
      <div className="grid lg:grid-cols-[minmax(0,1fr)_minmax(0,80rem)_minmax(0,1fr)]">
        <section className="bg-custard col-span-full row-start-1 grid lg:grid-cols-subgrid">
          <div className="px-4 pt-8 pb-10 sm:px-8 lg:col-start-2 lg:pt-14 lg:pr-[28rem] lg:pb-16">
            <h1 className="text-[clamp(2.75rem,6.4vw,6rem)] leading-[0.94]">
              {most.length
                ? `This week we are short of ${list.format(most)}`
                : "Our shelves are full this week. Thank you"}
            </h1>
            <p className="mt-6 text-xl">
              {nextOpen && (
                <strong className="font-extrabold">
                  {nextOpen === today
                    ? `Bring it today, ${info.hours}.`
                    : `Bring it on ${showDay(nextOpen)}, ${info.hours}.`}
                </strong>
              )}{" "}
              All of it goes to households in the valley.{" "}
              <Link to="/help" className="link">
                What we can use
              </Link>
            </p>
          </div>
        </section>

        {needs.length > 0 && (
          <section aria-labelledby="needs" className="col-span-full lg:row-start-2">
            <h2 id="needs" className="sr-only">
              What we need this week
            </h2>
            <Shelves needs={needs.slice(0, shelvesShown)} />
            <p className="bg-ink px-4 pt-1 pb-5 text-white sm:px-8">
              A dashed outline is a gap on our shelf. The numbers come from the warehouse.
              {others.length > 0 && ` We also need ${list.format(others)}.`}
            </p>
          </section>
        )}

        <section
          id="get-food"
          className="bg-pea relative z-1 px-4 py-10 text-white sm:px-8 lg:col-start-2 lg:row-start-1 lg:mt-10 lg:mr-8 lg:-mb-6 lg:w-[25rem] lg:self-end lg:justify-self-end lg:rounded-lg lg:px-7 lg:py-7"
        >
          <h2 className="text-4xl">Need food?</h2>
          <ol className="mt-5 grid gap-4 leading-snug">
            {[
              "Talk to your child’s school, your doctor or the council.",
              "They send us a short form, and we pack a parcel for your household.",
              "You choose a day to collect it, or we bring it to you.",
            ].map((step, index) => (
              <li key={step} className="flex gap-3">
                <span
                  aria-hidden
                  className="font-tag text-pea grid size-9 shrink-0 place-items-center rounded-xs bg-white text-2xl leading-none font-black"
                >
                  {index + 1}
                </span>
                {step}
              </li>
            ))}
          </ol>
          <p className="mt-5 leading-snug">
            You don’t know whom to ask? We help you find somebody.
          </p>
          <Phone
            phone={info.phone}
            className="bg-custard text-ink mt-3 flex min-h-14 items-center justify-center rounded-lg text-xl font-black hover:bg-white"
          >
            Call {info.phone}
          </Phone>
        </section>
      </div>

      <section className="mx-auto mt-16 grid max-w-7xl items-end gap-x-14 gap-y-8 px-4 sm:px-8 lg:grid-cols-[1fr_1.6fr]">
        <div>
          <h2 className="text-5xl">When we are open</h2>
          <p className="mt-5 text-2xl font-extrabold">
            {list.format(info.openDays)}
            <span className="block">{info.hours}</span>
          </p>
          <address className="mt-3 whitespace-pre-line not-italic">{info.address}</address>
        </div>
        <Doors open={info.openDays} />
      </section>
    </SiteFrame>
  );
}
