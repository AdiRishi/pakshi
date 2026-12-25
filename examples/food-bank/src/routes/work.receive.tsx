import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";

import { showUseBy } from "../calendar";
import { Field, Problem } from "../components/fields";
import { readText } from "../components/read-text";
import { useTask } from "../components/use-task";
import { openReceiving, receiveFood, takeBackFood } from "../functions/work";

export const Route = createFileRoute("/work/receive")({
  loader: () => openReceiving(),
  component: Receive,
});

function Receive() {
  const { today, foods, donors, arrivals } = Route.useLoaderData();
  const receive = useServerFn(receiveFood);
  const takeBack = useServerFn(takeBackFood);
  const { run, busy, problem } = useTask();

  const save = (form: HTMLFormElement) => {
    const typed = new FormData(form);
    const read = (name: string) => readText(typed, name);
    const data = {
      donor: read("donor"),
      foodId: read("foodId"),
      quantity: Number(read("quantity")),
      useBy: read("useBy") || null,
    };
    run(async () => {
      const answer = await receive({ data });
      if (answer) return answer;
      // The giver stays, because one car brings many kinds of food.
      form.reset();
      const donor = form.elements.namedItem("donor");
      if (donor instanceof HTMLInputElement) donor.value = data.donor;
      const food = form.elements.namedItem("foodId");
      if (food instanceof HTMLElement) food.focus();
      return undefined;
    });
  };

  return (
    <>
      <h1 className="text-5xl">Food in</h1>
      <form
        className="mt-6 grid gap-5 sm:grid-cols-2"
        onSubmit={(event) => {
          event.preventDefault();
          save(event.currentTarget);
        }}
      >
        <Field label="Who gave it?">
          <input name="donor" list="donors" autoComplete="off" maxLength={100} className="input" />
        </Field>
        <datalist id="donors">
          {donors.map((donor) => (
            <option key={donor}>{donor}</option>
          ))}
        </datalist>
        <Field label="What is it?">
          <select name="foodId" required defaultValue="" className="input">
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
        <Field label="How many?">
          <input
            name="quantity"
            type="number"
            inputMode="numeric"
            min={1}
            max={9999}
            required
            className="input"
          />
        </Field>
        <Field label="Use by, if it has a date">
          <input name="useBy" type="date" min={today} className="input" />
        </Field>
        <div className="grid gap-3 sm:col-span-2">
          <Problem>{problem}</Problem>
          <button disabled={busy} className="action text-xl">
            {busy ? "Saving" : "Add to the stock"}
          </button>
          <p className="text-river">
            Isn’t it in the list? A member of staff adds new kinds of food in Studio.
          </p>
        </div>
      </form>

      {arrivals.length > 0 && (
        <section className="mt-10">
          <h2 className="text-3xl">Came in today</h2>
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
                  <button
                    disabled={busy}
                    className="quiet"
                    onClick={() => run(() => takeBack({ data: { id } }))}
                  >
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
