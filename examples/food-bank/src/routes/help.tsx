import { createFileRoute, Link } from "@tanstack/react-router";
import { Form } from "pakshi/react";

import { Checkbox, Choices, Field } from "../components/fields";
import { Doors, Load } from "../components/figures";
import { No, Pack, type Looks } from "../components/pack";
import { Phone, SiteFrame } from "../components/site-frame";
import { openInfo } from "../functions/public";
import { weekdays } from "../rules";

export const Route = createFileRoute("/help")({
  loader: () => openInfo(),
  head: () => ({ meta: [{ title: "How to help: Tamar Valley Food Bank" }] }),
  component: Help,
});

const useful: Looks[] = [
  { container: "Tin", picture: "Beans" },
  { container: "Jar", picture: "Strawberries" },
  { container: "Packet", picture: "Oats" },
  { container: "Box", picture: "Milk" },
  { container: "Packet", picture: "Nappies" },
  { container: "Box", picture: "Toothbrush" },
];

const list = new Intl.ListFormat("en-GB");

function Help() {
  const info = Route.useLoaderData();
  return (
    <SiteFrame info={info}>
      <section className="bg-custard">
        <div className="mx-auto grid max-w-7xl items-end gap-x-14 gap-y-8 px-4 pt-8 pb-12 sm:px-8 lg:grid-cols-2 lg:pt-14">
          <div>
            <h1 className="text-6xl sm:text-8xl">Bring food</h1>
            <p className="mt-6 max-w-2xl text-xl">
              Look at{" "}
              <Link to="/" className="link">
                what is missing this week
              </Link>
              , and bring it to the warehouse on {list.format(info.openDays)}, {info.hours}. You
              don’t need to call first.
            </p>
          </div>
          <Doors open={info.openDays} />
        </div>
      </section>
      <div className="grid lg:grid-cols-2">
        <section className="bg-mint px-4 py-10 sm:px-8 lg:pl-[max(2rem,calc(50vw-38rem))]">
          <h2 className="text-4xl">We can use</h2>
          <div className="border-ink mt-6 flex items-end gap-2 border-b-8 px-2 sm:gap-4">
            {useful.map((looks) => (
              <Pack key={looks.picture} {...looks} className="block max-w-20 min-w-0 flex-1" />
            ))}
          </div>
          <p className="mt-6 max-w-xl">
            Tins, jars, packets and long-life milk with at least a month left on them. Nappies, soap
            and toothpaste, too.
          </p>
        </section>
        <section className="bg-blush px-4 py-10 sm:px-8 lg:pr-[max(2rem,calc(50vw-38rem))]">
          <h2 className="text-4xl">We can’t use</h2>
          <ul className="mt-6 grid gap-3 text-xl font-extrabold sm:grid-cols-2">
            {[
              "Anything opened",
              "Anything home-made",
              "Food past its date",
              "Food that must stay frozen",
            ].map((one) => (
              <li key={one} className="flex items-center gap-3">
                <No className="text-tomato size-9 shrink-0" />
                {one}
              </li>
            ))}
          </ul>
          <h2 className="mt-10 text-2xl">Shops and farms</h2>
          <p className="mt-2 max-w-xl">
            Do you have more than fits in a car? Call us on <Phone phone={info.phone} />, and we
            find a time and a van.
          </p>
        </section>
      </div>

      <section
        id="volunteer"
        className="mx-auto mt-16 grid max-w-7xl gap-x-14 px-4 sm:px-8 lg:grid-cols-[1fr_1.4fr]"
      >
        <div>
          <h2 className="text-5xl sm:text-6xl">Give a morning</h2>
          <p className="mt-5 max-w-md text-xl">
            About thirty volunteers pack, sort and drive. You choose the days, and somebody shows
            you around the first time.
          </p>
          <div className="border-ink mt-8 max-w-md border-b-8">
            <Load packed={9} toPack={3} />
          </div>
        </div>
        <Form
          to="volunteers"
          className="mt-8 grid gap-5 lg:mt-0"
          button={<button className="action justify-self-start">Offer to volunteer</button>}
          thanks="Thank you. We will call or write to you."
          showThanks={(text) => (
            <div className="tag mt-8 grid content-center gap-4 p-6 text-4xl lg:mt-0">{text}</div>
          )}
        >
          {({ errors }) => (
            <>
              <Field label="Your name" problem={errors["name"]}>
                <input name="name" autoComplete="name" required className="input" />
              </Field>
              <Field label="Your email" problem={errors["email"]}>
                <input name="email" type="email" autoComplete="email" required className="input" />
              </Field>
              <Field label="Your phone number, if you prefer a call" problem={errors["phone"]}>
                <input name="phone" type="tel" autoComplete="tel" className="input" />
              </Field>
              <Choices legend="Days when you could come" problem={errors["days"]}>
                {weekdays.map((day) => (
                  <Checkbox key={day} name="days" value={day} label={day} />
                ))}
              </Choices>
              <Choices legend="Driving" problem={errors["canDrive"]}>
                <Checkbox name="canDrive" label="I can drive a van" />
              </Choices>
              <Field label="Anything we should know" problem={errors["message"]}>
                <textarea name="message" rows={3} maxLength={1000} className="input" />
              </Field>
            </>
          )}
        </Form>
      </section>
    </SiteFrame>
  );
}
