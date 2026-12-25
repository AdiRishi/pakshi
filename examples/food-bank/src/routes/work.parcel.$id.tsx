import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";

import { showUseBy } from "../calendar";
import { Problem } from "../components/fields";
import { useTask } from "../components/use-task";
import { markOutcome, openPacking, pack, undoPacking } from "../functions/work";
import { collects } from "../rules";

export const Route = createFileRoute("/work/parcel/$id")({
  loader: ({ params }) => openPacking({ data: params }),
  component: Parcel,
  notFoundComponent: () => (
    <>
      <h1 className="text-5xl">This parcel isn’t for today</h1>
      <p className="mt-4">
        A parcel only opens on its own day. Staff may have moved or cancelled it.
      </p>
    </>
  ),
});

type Packing = Awaited<ReturnType<typeof openPacking>>;
type Food = Packing["foods"][number];

const list = new Intl.ListFormat("en-GB");

function Parcel() {
  const parcel = Route.useLoaderData();
  const { name, adults, ages, by, cannotEat, noCooker, noFridge, note } = parcel;
  const care = [
    cannotEat.length > 0 && `No ${list.format(cannotEat.map((one) => one.toLowerCase()))}`,
    noCooker && "No cooker",
    noFridge && "No fridge",
  ].filter((one) => one !== false);
  return (
    <>
      <h1 className="text-5xl">{name}</h1>
      <p className="mt-2 text-xl">
        {adults} {adults === 1 ? "adult" : "adults"}
        {ages.length > 0 &&
          `, ${ages.length === 1 ? "a child" : "children"} of ${list.format(ages.map(String))}`}
        . {by === collects ? "They collect it." : `Goes with ${by}.`}
      </p>
      {care.length > 0 && (
        <ul className="mt-4 flex flex-wrap gap-2">
          {care.map((one) => (
            <li key={one} className="bg-berry rounded-md px-4 py-2 text-xl font-bold text-white">
              {one}
            </li>
          ))}
        </ul>
      )}
      {note && <p className="border-berry mt-4 border-l-4 pl-4 whitespace-pre-line">{note}</p>}
      {parcel.status === "To pack" ? <PackingList {...parcel} /> : <Packed {...parcel} />}
    </>
  );
}

function PackingList({ id, foods }: Packing) {
  const send = useServerFn(pack);
  const { run, busy, problem } = useTask();
  const [changed, setChanged] = useState<Readonly<Record<string, number>>>({});

  // Somebody else can take food while this list is open, so what is here now always wins.
  const amountOf = ({ id, suggested, here }: Food) => Math.min(changed[id] ?? suggested, here);
  const suitable = foods.filter(({ against }) => !against);
  const unsuitable = foods.filter(({ against }) => against);
  const chosen = suitable
    .map((food) => [food.id, amountOf(food)] as const)
    .filter(([, amount]) => amount > 0);
  const things = chosen.reduce((sum, [, amount]) => sum + amount, 0);

  const showRow = (food: Food) => (
    <Row
      key={food.id}
      food={food}
      amount={amountOf(food)}
      onChange={(amount) => setChanged((before) => ({ ...before, [food.id]: amount }))}
    />
  );
  return (
    <>
      <h2 className="mt-8 text-3xl">Usual for this household</h2>
      <ul className="divide-mist mt-2 divide-y-2">
        {suitable.filter(({ suggested }) => suggested > 0).map(showRow)}
      </ul>
      <h2 className="mt-8 text-3xl">Also on the shelves</h2>
      <ul className="divide-mist mt-2 divide-y-2">
        {suitable.filter(({ suggested }) => suggested === 0).map(showRow)}
      </ul>
      {unsuitable.length > 0 && (
        <details className="mt-8">
          <summary className="py-2 font-bold">Not for this household: {unsuitable.length}</summary>
          <ul>
            {unsuitable.map(({ id, name, against }) => (
              <li key={id} className="py-1">
                {name}. {against}.
              </li>
            ))}
          </ul>
        </details>
      )}
      <div className="border-tin fixed inset-x-0 bottom-0 border-t-2 bg-white">
        <div className="mx-auto grid max-w-3xl gap-2 px-4 py-3">
          <Problem>{problem}</Problem>
          <button
            disabled={busy || things === 0}
            className="action text-xl"
            onClick={() => run(() => send({ data: { id, contents: Object.fromEntries(chosen) } }))}
          >
            {busy ? "Saving" : `Packed: ${things} ${things === 1 ? "thing" : "things"}`}
          </button>
        </div>
      </div>
    </>
  );
}

function Row({
  food: { name, shelf, here, oldest },
  amount,
  onChange,
}: {
  food: Food;
  amount: number;
  onChange: (amount: number) => void;
}) {
  const step =
    "size-12 rounded-md border-2 border-tin text-2xl font-bold hover:border-ink disabled:opacity-40";
  return (
    <li className="flex items-center gap-2 py-3 sm:gap-3">
      <span className="tag w-12 shrink-0 rounded-sm py-1 text-center text-2xl">{shelf}</span>
      <span className="flex-1 leading-tight">
        <span className="font-bold">{name}</span>
        <span className="text-river block text-base">
          {here} here{oldest && `. Take ${showUseBy(oldest)} first`}
        </span>
      </span>
      <button
        type="button"
        aria-label={`One less: ${name}`}
        disabled={amount === 0}
        className={step}
        onClick={() => onChange(amount - 1)}
      >
        −
      </button>
      <output aria-label={name} className="w-7 text-center text-2xl font-bold">
        {amount}
      </output>
      <button
        type="button"
        aria-label={`One more: ${name}`}
        disabled={amount === here}
        className={step}
        onClick={() => onChange(amount + 1)}
      >
        +
      </button>
    </li>
  );
}

function Packed({ id, status, packed }: Packing) {
  const undo = useServerFn(undoPacking);
  const mark = useServerFn(markOutcome);
  const { run, busy, problem } = useTask();
  return (
    <>
      <h2 className="mt-8 text-3xl">{status}</h2>
      <ul className="mt-2">
        {packed.map(({ id, food, quantity }) => (
          <li key={id} className="py-1">
            {quantity} × {food}
          </li>
        ))}
      </ul>
      <div className="mt-6 grid gap-3">
        <Problem>{problem}</Problem>
        {status === "Packed" ? (
          <button
            disabled={busy}
            className="quiet"
            onClick={() => run(() => undo({ data: { id } }))}
          >
            Pack it again: everything goes back on the shelves
          </button>
        ) : (
          <button
            disabled={busy}
            className="quiet"
            onClick={() => run(() => mark({ data: { id, status: "Packed" } }))}
          >
            That was wrong: it is still here
          </button>
        )}
      </div>
    </>
  );
}
