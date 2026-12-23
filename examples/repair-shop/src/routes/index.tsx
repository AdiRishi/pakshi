import { Link, createFileRoute } from "@tanstack/react-router";

import { Unavailable } from "../components/notice";
import { ServiceList } from "../components/service-list";
import { SiteHeader } from "../components/site-header";
import { Wheel } from "../components/wheel";
import { shop } from "../shop";
import { listServices } from "../site.functions";

export const Route = createFileRoute("/")({
  loader: () => listServices(),
  component: Home,
  errorComponent: Unavailable,
});

const steps = [
  ["You drop it off", "Book a day and tell us what the bike is doing, or not doing."],
  ["We look it over", "You get an estimate before anyone picks up a spanner."],
  ["You say go", "We start once you agree. Follow the repair until it is ready to collect."],
] as const;

function Home() {
  const services = Route.useLoaderData();
  return (
    <>
      <div className="bg-celeste relative z-10">
        <SiteHeader />
      </div>
      <main>
        <div className="hero">
          <div className="page relative z-10 pt-12 md:pt-[4vw] md:pb-[8vw]">
            <h1>Back in good nick</h1>
            <p className="mt-8 max-w-[25rem] text-xl leading-snug">
              Buckled wheel? Skipping gears? Mystery creak? Bring your bike in and we will sort it.
            </p>
            <Link to="/book" className="button mt-8">
              Book a repair
            </Link>
          </div>
          <Wheel className="hero-wheel" />
        </div>
        <section aria-labelledby="prices" className="page section split">
          <h2 id="prices" className="heading">
            Repairs and prices
          </h2>
          {services.length > 0 ? (
            <ServiceList
              services={services}
              action={({ id, data }) => (
                <Link to="/book" search={{ service: id }} className="link font-semibold">
                  Book<span className="sr-only"> {data.name}</span>
                </Link>
              )}
            />
          ) : (
            <p className="max-w-[36rem] text-lg leading-relaxed">
              Our price list is being updated. Call us on {shop.phone} for a price.
            </p>
          )}
        </section>
        <section aria-labelledby="how" className="bg-mist">
          <div className="page section">
            <h2 id="how" className="heading">
              No surprise bills
            </h2>
            <ol className="mt-12 grid gap-10 md:grid-cols-3">
              {steps.map(([title, detail]) => (
                <li key={title} className="max-w-[22rem]">
                  <h3 className="text-2xl font-bold tracking-[-0.03em]">{title}</h3>
                  <p className="mt-3 text-lg leading-relaxed">{detail}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>
      </main>
      <footer className="bg-ink text-white">
        <div className="page section split">
          <h2 className="heading">Find us</h2>
          <address className="text-xl leading-relaxed not-italic">
            {shop.address}
            <br />
            {shop.hours}
            <br />
            <a href={`tel:${shop.phone.replaceAll(" ", "")}`} className="link">
              {shop.phone}
            </a>
            <br />
            <a href={`mailto:${shop.email}`} className="link">
              {shop.email}
            </a>
          </address>
        </div>
      </footer>
    </>
  );
}
