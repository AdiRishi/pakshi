import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { z } from "zod";

import { showDay } from "../calendar";
import { Checkbox, Choices, Field, Problem, Radio } from "../components/fields";
import { readText } from "../components/read-text";
import { useTask } from "../components/use-task";
import { familySchema } from "../family";
import { openReferral, send } from "../functions/partners";
import { allergens, type Allergen } from "../rules";

export const Route = createFileRoute("/partners/new")({
  loader: () => openReferral(),
  component: NewFamily,
});

type Problems = z.core.$ZodFlattenedError<z.input<typeof familySchema>>["fieldErrors"];

const readForm = (form: FormData) => {
  const read = (name: string) => readText(form, name);
  return {
    name: read("name"),
    phone: read("phone"),
    address: read("address"),
    postcode: read("postcode"),
    adults: read("adults"),
    ages: read("ages"),
    cannotEat: allergens.filter((one): one is Allergen => form.getAll("cannotEat").includes(one)),
    noCooker: form.has("noCooker"),
    noFridge: form.has("noFridge"),
    note: read("note"),
    delivery: read("how") === "delivery",
    day: read("day"),
  };
};

function NewFamily() {
  const { collections, deliveries } = Route.useLoaderData();
  const sendFamily = useServerFn(send);
  const { run, busy, problem } = useTask();
  const [problems, setProblems] = useState<Problems>({});
  const [delivery, setDelivery] = useState(false);
  const [chosen, setDay] = useState("");
  const days = delivery ? deliveries : collections.map((day) => ({ day, left: 1 }));
  const day = days.some((one) => one.day === chosen) ? chosen : "";

  // Not `action`: React empties the form after an action, also when something is wrong.
  const submit = (form: HTMLFormElement) => {
    const data = readForm(new FormData(form));
    const checked = familySchema.safeParse(data);
    setProblems(checked.error ? z.flattenError(checked.error).fieldErrors : {});
    if (checked.success) run(() => sendFamily({ data }));
  };

  return (
    <form
      noValidate
      className="grid gap-6"
      onSubmit={(event) => {
        event.preventDefault();
        submit(event.currentTarget);
      }}
    >
      <h1 className="text-5xl">Send a family</h1>
      <div className="grid gap-6 sm:grid-cols-2">
        <Field label="Who collects or opens the door?" problem={problems.name?.[0]}>
          <input name="name" autoComplete="off" className="input" />
        </Field>
        <Field label="Their phone number" problem={problems.phone?.[0]}>
          <input name="phone" type="tel" autoComplete="off" className="input" />
        </Field>
        <Field label="Address" problem={problems.address?.[0]}>
          <input name="address" autoComplete="off" className="input" />
        </Field>
        <Field label="Postcode" problem={problems.postcode?.[0]}>
          <input name="postcode" autoComplete="off" className="input" />
        </Field>
        <Field label="How many adults?" problem={problems.adults?.[0]}>
          <input name="adults" type="number" min={1} defaultValue={1} className="input" />
        </Field>
        <Field label="Ages of the children, such as 3, 7, 12" problem={problems.ages?.[0]}>
          <input name="ages" autoComplete="off" className="input" />
        </Field>
      </div>
      <Choices legend="They can’t eat">
        {allergens.map((one) => (
          <Checkbox key={one} name="cannotEat" value={one} label={one} />
        ))}
      </Choices>
      <Choices legend="At home they have">
        <Checkbox name="noCooker" label="No cooker" />
        <Checkbox name="noFridge" label="No fridge" />
      </Choices>
      <Choices legend="How do they get the parcel?">
        <Radio
          name="how"
          value="collect"
          label="They collect it"
          checked={!delivery}
          onChoose={() => setDelivery(false)}
        />
        <Radio
          name="how"
          value="delivery"
          label="They need a delivery"
          checked={delivery}
          onChoose={() => setDelivery(true)}
        />
      </Choices>
      <Choices legend="On which day?" problem={problems.day?.[0]}>
        {days.map((one) => (
          <Radio
            key={one.day}
            name="day"
            value={one.day}
            label={one.left ? showDay(one.day) : `${showDay(one.day)}, vans full`}
            checked={day === one.day}
            disabled={!one.left}
            onChoose={() => setDay(one.day)}
          />
        ))}
        {days.length === 0 && <p>There is no free day in the next two weeks. Please call us.</p>}
      </Choices>
      <Field
        label="Anything else"
        help="Another diet, a baby who needs milk, a door that is hard to find"
        problem={problems.note?.[0]}
      >
        <textarea name="note" rows={3} maxLength={500} className="input" />
      </Field>
      {Object.keys(problems).length > 0 && (
        <Problem>Something is missing. Look for the red lines above.</Problem>
      )}
      <Problem>{problem}</Problem>
      <button disabled={busy} className="action text-xl">
        {busy ? "Sending" : "Send this family"}
      </button>
    </form>
  );
}
