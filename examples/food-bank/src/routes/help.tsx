import { createFileRoute, Link } from "@tanstack/react-router";
import { Form } from "pakshi/react";

import { Checkbox, Choices, Field } from "../components/fields";
import { SiteFrame } from "../components/site-frame";
import { openInfo } from "../functions/public";
import { weekdays } from "../rules";

export const Route = createFileRoute("/help")({
  loader: () => openInfo(),
  head: () => ({ meta: [{ title: "How to help: Tamar Valley Food Bank" }] }),
  component: Help,
});

const list = new Intl.ListFormat("en-GB");

function Help() {
  const info = Route.useLoaderData();
  return (
    <SiteFrame info={info}>
      <div className="mx-auto grid max-w-6xl gap-14 px-4 pt-8 sm:pt-14 lg:grid-cols-2">
        <section>
          <h1 className="text-6xl sm:text-7xl">Bring food</h1>
          <p className="mt-5">
            Look at{" "}
            <Link to="/" className="font-bold underline underline-offset-4">
              what is missing this week
            </Link>
            , and bring it to the warehouse on {list.format(info.openDays)}, {info.hours}. You don’t
            need to call first.
          </p>
          <h2 className="mt-8 text-3xl">We can use</h2>
          <p className="mt-2">
            Tins, jars, packets and long-life milk with at least a month left on them. Nappies, soap
            and toothpaste, too.
          </p>
          <h2 className="mt-8 text-3xl">We can’t use</h2>
          <p className="mt-2">
            Anything opened, home-made or past its date, and nothing that must stay frozen.
          </p>
          <h2 className="mt-8 text-3xl">Shops and farms</h2>
          <p className="mt-2">
            Do you have more than fits in a car? Call us on {info.phone}, and we find a time and a
            van.
          </p>
        </section>

        <section id="volunteer">
          <h2 className="text-6xl sm:text-7xl">Give a morning</h2>
          <p className="mt-5">
            About thirty volunteers pack, sort and drive. You choose the days, and somebody shows
            you around the first time.
          </p>
          <Form
            to="volunteers"
            className="mt-6 grid gap-5"
            button={<button className="action justify-self-start">Offer to volunteer</button>}
            thanks="Thank you. We will call or write to you."
            showThanks={(text) => <div className="tag mt-6 grid gap-4 p-5 text-3xl">{text}</div>}
          >
            {({ errors }) => (
              <>
                <Field label="Your name" problem={errors["name"]}>
                  <input name="name" autoComplete="name" required className="input" />
                </Field>
                <Field label="Your email" problem={errors["email"]}>
                  <input
                    name="email"
                    type="email"
                    autoComplete="email"
                    required
                    className="input"
                  />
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
      </div>
    </SiteFrame>
  );
}
