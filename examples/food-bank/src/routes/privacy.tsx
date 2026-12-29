import { createFileRoute } from "@tanstack/react-router";

import { Phone, SiteFrame } from "../components/site-frame";
import { openInfo } from "../functions/public";

export const Route = createFileRoute("/privacy")({
  loader: () => openInfo(),
  head: () => ({ meta: [{ title: "What we keep about people: Tamar Valley Food Bank" }] }),
  component: Privacy,
});

function Privacy() {
  const info = Route.useLoaderData();
  return (
    <SiteFrame info={info}>
      <div className="bg-custard">
        <h1 className="mx-auto max-w-2xl px-4 pt-8 pb-12 text-6xl sm:pt-14 sm:text-7xl">
          What we keep about people
        </h1>
      </div>
      <article className="mx-auto max-w-2xl px-4">
        <h2 className="mt-12 text-3xl">Families</h2>
        <p className="mt-3">
          The school, doctor or council team that sends a family gives us a name, an address, a
          phone number, the size of the household, the ages of the children and what they can’t eat.
          We need this to pack the right food and to bring it.
        </p>
        <p className="mt-3">
          Our four members of staff see it. Volunteers see it on the day of the parcel only. Whoever
          sent the family sees what happened to the parcel, and nobody else does.
        </p>
        <p className="mt-3">
          We delete it before a year has passed. We give the council the number of households,
          adults and children in each postcode area, and never a name or an address.
        </p>
        <h2 className="mt-12 text-3xl">Volunteers and partners</h2>
        <p className="mt-3">
          We keep your name, your email address and what you wrote to us for as long as you work
          with us. If you volunteer, we also record which shifts you book and whether you attend.
          Other volunteers can see how many places are left, but not who booked them.
        </p>
        <h2 className="mt-12 text-3xl">Your rights</h2>
        <p className="mt-3">
          Ask us what we have about you, and we show it, correct it or delete it. Write to{" "}
          <a href={`mailto:${info.email}`} className="link">
            {info.email}
          </a>{" "}
          or call <Phone phone={info.phone} />.
        </p>
      </article>
    </SiteFrame>
  );
}
