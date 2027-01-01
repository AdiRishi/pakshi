import { createFileRoute } from "@tanstack/react-router";
import { useAction } from "pakshi/react";
import { useState } from "react";

import { showUseBy } from "../calendar";
import { Problem } from "../components/fields";
import { Household } from "../components/figures";
import { No, Shelf } from "../components/pack";
import { markOutcome, openPacking, pack, undoPacking } from "../functions/work";
import { collects } from "../rules";

export const Route = createFileRoute("/work/parcel/$id")({
  loader: ({ params }) => openPacking(params),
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
      <h1 className="text-5xl sm:text-6xl">{name}</h1>
      <p className="mt-3 mb-4 text-xl">
        {adults} {adults === 1 ? "adult" : "adults"}
        {ages.length > 0 &&
          `, ${ages.length === 1 ? "a child" : "children"} of ${list.format(ages.map(String))}`}
        . {by === collects ? "They collect it." : `Goes with ${by}.`}
      </p>
      <Household adults={adults} ages={ages} />
      {care.length > 0 && (
        <ul className="mt-5 flex flex-wrap gap-2">
          {care.map((one) => (
            <li
              key={one}
              className="bg-tomato flex items-center gap-2.5 rounded-lg px-4 py-2 text-xl font-extrabold text-white"
            >
              <No className="size-6" />
              {one}
            </li>
          ))}
        </ul>
      )}
      {note && (
        <p className="bg-blush mt-3 rounded-lg px-4 py-3 text-xl whitespace-pre-line">{note}</p>
      )}
      {parcel.status === "To pack" ? <PackingList {...parcel} /> : <Packed {...parcel} />}
    </>
  );
}

function PackingList({ id, foods }: Packing) {
  const { run, pending, refused } = useAction(pack);
  const [changed, setChanged] = useState<Readonly<Record<string, number>>>({});

  // Somebody else can take food while this list is open, so what is here now always wins.
  const amountOf = ({ id, suggested, here }: Food) => Math.min(changed[id] ?? suggested, here);
  const suitable = foods.filter(({ against }) => !against);
  const extra = suitable.filter(({ suggested }) => suggested === 0);
  const unsuitable = foods.filter(({ against }) => against);
  const contents = suitable
    .map((food) => ({ foodId: food.id, quantity: amountOf(food) }))
    .filter(({ quantity }) => quantity > 0);
  const things = contents.reduce((sum, { quantity }) => sum + quantity, 0);

  const showRow = (food: Food) => (
    <Row
      key={food.id}
      food={food}
      amount={amountOf(food)}
      disabled={pending}
      onChange={(amount) => setChanged((before) => ({ ...before, [food.id]: amount }))}
    />
  );
  return (
    <>
      <h2 className="mt-8 text-3xl">Usual for this household</h2>
      <ul className="divide-foil mt-2 divide-y-2">
        {suitable.filter(({ suggested }) => suggested > 0).map(showRow)}
      </ul>
      {extra.length > 0 && (
        <>
          <h2 className="mt-8 text-3xl">Also on the shelves</h2>
          <ul className="divide-foil mt-2 divide-y-2">{extra.map(showRow)}</ul>
        </>
      )}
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
      <div className="bg-ink fixed inset-x-0 bottom-0">
        <div className="mx-auto grid max-w-3xl gap-2 px-4 py-3">
          <Problem>{refused?.message}</Problem>
          <button
            disabled={pending || things === 0}
            className="bg-custard text-ink min-h-14 rounded-lg px-5 text-xl font-black hover:bg-white disabled:opacity-60"
            onClick={() => run({ id, contents })}
          >
            {pending ? "Saving" : `Packed: ${things} ${things === 1 ? "thing" : "things"}`}
          </button>
        </div>
      </div>
    </>
  );
}

function Row({
  food: { name, shelf, container, picture, here, oldest },
  amount,
  disabled,
  onChange,
}: {
  food: Food;
  amount: number;
  disabled: boolean;
  onChange: (amount: number) => void;
}) {
  const step =
    "size-12 shrink-0 rounded-lg border-2 border-ink text-2xl font-extrabold hover:bg-mist disabled:opacity-30";
  return (
    <li className="flex items-center gap-2 py-3 sm:gap-3">
      <Shelf shelf={shelf} container={container} picture={picture} />
      <span className="flex-1 leading-tight">
        <span className="block font-extrabold text-balance">{name}</span>
        <span className="text-plum block text-base">
          {here} here{oldest && `. Take ${showUseBy(oldest)} first`}
        </span>
      </span>
      <button
        type="button"
        aria-label={`One less: ${name}`}
        disabled={disabled || amount === 0}
        className={step}
        onClick={() => onChange(amount - 1)}
      >
        −
      </button>
      <output
        aria-label={name}
        className={`w-7 text-center text-2xl ${amount ? "font-black" : "text-plum"}`}
      >
        {amount}
      </output>
      <button
        type="button"
        aria-label={`One more: ${name}`}
        disabled={disabled || amount === here}
        className={step}
        onClick={() => onChange(amount + 1)}
      >
        +
      </button>
    </li>
  );
}

function Packed({ id, status, packed }: Packing) {
  const undo = useAction(undoPacking);
  const mark = useAction(markOutcome);
  const pending = undo.pending || mark.pending;
  return (
    <>
      <h2 className="mt-8 text-3xl">{status}</h2>
      <ul className="mt-3 text-xl">
        {packed.map(({ id, food, quantity }) => (
          <li key={id} className="py-1">
            {quantity} × {food}
          </li>
        ))}
      </ul>
      <div className="mt-6 grid gap-3">
        <Problem>{undo.refused?.message ?? mark.refused?.message}</Problem>
        {status === "Packed" ? (
          <button disabled={pending} className="quiet" onClick={() => undo.run({ id })}>
            Pack it again: everything goes back on the shelves
          </button>
        ) : (
          <button
            disabled={pending}
            className="quiet"
            onClick={() => mark.run({ id, status: "Packed" })}
          >
            That was wrong: it is still here
          </button>
        )}
      </div>
    </>
  );
}
