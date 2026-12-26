import { createFileRoute } from "@tanstack/react-router";
import { ActionForm, useAction } from "pakshi/react";
import { useState } from "react";

import { showUseBy } from "../calendar";
import { Field, Problem } from "../components/fields";
import { openReceiving, receiveFood, takeBackFood } from "../functions/work";

export const Route = createFileRoute("/work/receive")({
  loader: () => openReceiving(),
  component: Receive,
});

function Receive() {
  const { today, foods, donors, arrivals } = Route.useLoaderData();
  const [donor, setDonor] = useState("");
  const { run: takeBack, pending, refused } = useAction(takeBackFood);

  return (
    <>
      <h1 className="text-5xl">Food in</h1>
      <ActionForm
        action={receiveFood}
        className="mt-6 grid gap-5 sm:grid-cols-2"
        onReset={({ currentTarget }) => {
          const food = currentTarget.elements.namedItem("foodId");
          if (food instanceof HTMLElement) food.focus();
        }}
      >
        {(form) => (
          <>
            {/* The giver stays, because one car brings many kinds of food. */}
            <Field label="Who gave it?" problem={form.errors.donor}>
              <input
                {...form.field("donor")}
                {...(donor && { defaultValue: donor })}
                onChange={(event) => setDonor(event.target.value)}
                list="donors"
                autoComplete="off"
                className="input"
              />
            </Field>
            <datalist id="donors">
              {donors.map((donor) => (
                <option key={donor}>{donor}</option>
              ))}
            </datalist>
            <Field label="What is it?" problem={form.errors.foodId}>
              <select defaultValue="" {...form.field("foodId")} className="input">
                <option value="" disabled>
                  Choose
                </option>
                {foods.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="How many?" problem={form.errors.quantity}>
              <input {...form.field("quantity")} inputMode="numeric" className="input" />
            </Field>
            <Field label="Use by, if it has a date" problem={form.errors.useBy}>
              <input {...form.field("useBy")} min={today} className="input" />
            </Field>
            <div className="grid gap-3 sm:col-span-2">
              <Problem>{form.refused?.message}</Problem>
              <button disabled={form.pending} className="action text-xl">
                {form.pending ? "Saving" : "Add to the stock"}
              </button>
              <p className="text-river">
                Isn’t it in the list? A member of staff adds new kinds of food in Studio.
              </p>
            </div>
          </>
        )}
      </ActionForm>

      {arrivals.length > 0 && (
        <section className="mt-10">
          <h2 className="text-3xl">Came in today</h2>
          <Problem>{refused?.message}</Problem>
          <ul className="divide-mist mt-2 divide-y-2">
            {arrivals.map(({ id, food, shelf, arrived, useBy, donor, untouched }) => (
              <li key={id} className="flex items-center gap-3 py-3">
                <span className="tag w-14 shrink-0 rounded-sm py-1 text-center text-2xl">
                  {shelf}
                </span>
                <span className="flex-1 leading-tight">
                  <span className="font-bold">
                    {arrived} × {food}
                  </span>
                  <span className="text-river block text-base">
                    {[useBy && `Use by ${showUseBy(useBy)}`, donor && `from ${donor}`]
                      .filter(Boolean)
                      .join(", ")}
                  </span>
                </span>
                {untouched && (
                  <button disabled={pending} className="quiet" onClick={() => takeBack({ id })}>
                    Undo
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
