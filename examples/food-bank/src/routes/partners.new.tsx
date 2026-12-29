import { createFileRoute } from "@tanstack/react-router";
import { ActionForm } from "pakshi/react";
import { useState } from "react";

import { showDay } from "../calendar";
import { Checkbox, Choices, Field, Problem, Radio } from "../components/fields";
import { openReferral, send } from "../functions/partners";
import { allergens } from "../rules";

export const Route = createFileRoute("/partners/new")({
  loader: () => openReferral(),
  component: NewFamily,
});

function NewFamily() {
  const { collections, deliveries } = Route.useLoaderData();
  const [how, setHow] = useState<"collect" | "delivery">("collect");
  const days = how === "delivery" ? deliveries : collections.map((day) => ({ day, left: 1 }));
  return (
    <ActionForm action={send} noValidate className="grid gap-6">
      {(form) => (
        <>
          <h1 className="text-5xl sm:text-6xl">Send a family</h1>
          <div className="grid gap-6 sm:grid-cols-2">
            <Field label="Who collects or opens the door?" problem={form.errors.name}>
              <input {...form.field("name")} autoComplete="off" className="input" />
            </Field>
            <Field label="Their phone number" problem={form.errors.phone}>
              <input {...form.field("phone")} autoComplete="off" className="input" />
            </Field>
            <Field label="Address" problem={form.errors.address}>
              <input {...form.field("address")} autoComplete="off" className="input" />
            </Field>
            <Field label="Postcode" problem={form.errors.postcode}>
              <input {...form.field("postcode")} autoComplete="off" className="input" />
            </Field>
            <Field label="How many adults?" problem={form.errors.adults}>
              <input {...form.field("adults")} className="input" />
            </Field>
            <Field label="Ages of the children, such as 0, 7, 12" problem={form.errors.ages}>
              <input {...form.field("ages")} autoComplete="off" className="input" />
            </Field>
          </div>
          <Choices legend="They can’t eat">
            {allergens.map((one) => (
              <Checkbox key={one} {...form.option("cannotEat", one)} label={one} />
            ))}
          </Choices>
          <Choices legend="At home there is">
            <Checkbox {...form.field("noCooker")} label="No cooker" />
            <Checkbox {...form.field("noFridge")} label="No fridge" />
          </Choices>
          <Choices legend="How do they get the parcel?">
            <Radio
              {...form.option("how", "collect")}
              label="They collect it"
              onChange={() => setHow("collect")}
            />
            <Radio
              {...form.option("how", "delivery")}
              label="They need a delivery"
              onChange={() => setHow("delivery")}
            />
          </Choices>
          <Choices legend="On which day?" problem={form.errors.day}>
            {days.map((one) => (
              <Radio
                // Another list of days begins without a choice.
                key={`${how} ${one.day}`}
                {...form.option("day", one.day)}
                label={one.left ? showDay(one.day) : `${showDay(one.day)}, vans full`}
                disabled={!one.left}
              />
            ))}
            {days.length === 0 && (
              <p>There is no free day in the next two weeks. Please call us.</p>
            )}
          </Choices>
          <Field
            label="Anything else"
            help="Another diet, a baby who needs milk, a door that is hard to find"
            problem={form.errors.note}
          >
            <textarea {...form.field("note")} rows={3} className="input" />
          </Field>
          <Problem>{form.refused?.message}</Problem>
          <button disabled={form.pending} className="action text-xl">
            {form.pending ? "Sending" : "Send this family"}
          </button>
        </>
      )}
    </ActionForm>
  );
}
