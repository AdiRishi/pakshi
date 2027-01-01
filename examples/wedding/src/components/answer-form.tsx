import { useAction } from "pakshi/react";
import { useState, type ReactNode, type SubmitEvent } from "react";

import { readAnswers } from "../answers";
import { sendAnswers } from "../calls";
import type { Invitation } from "../invitation";
import { mains, type Part } from "../wedding";
import { words } from "../words";
import { Art } from "./art";

type Guest = Invitation["guests"][number];

function Choice({
  children,
  className = "rounded-full",
  ...input
}: {
  children: ReactNode;
  className?: string;
  name: string;
  value: string;
  defaultChecked: boolean;
  onChange?: () => void;
}) {
  return (
    <label
      className={`border-pine has-checked:border-wine has-checked:bg-petal hover:bg-blush relative flex min-h-14 cursor-pointer items-center gap-2.5 border-2 px-3.5 py-2 has-focus-visible:outline-3 has-focus-visible:outline-offset-3 sm:gap-3 sm:px-5 ${className}`}
    >
      <input type="radio" required className="accent-wine z-10 size-5 shrink-0" {...input} />
      <span>{children}</span>
    </label>
  );
}

function GuestFields({
  guest,
  invitation,
  disabled,
}: {
  guest: Guest;
  invitation: Invitation;
  disabled: boolean;
}) {
  const { language, parts, busSeatsLeft } = invitation;
  const say = words[language];
  const [comesToWedding, setComesToWedding] = useState(guest.wedding === "Yes");
  const field = (name: Part | "main" | "bus" | "allergies") => `${guest.id}.${name}`;
  const choose = (part: Part, comes: boolean) =>
    part === "wedding" ? () => setComesToWedding(comes) : undefined;

  return (
    <fieldset
      disabled={disabled}
      className="border-petal grid gap-x-12 border-t-4 py-10 lg:grid-cols-[17rem_1fr] lg:py-14"
    >
      <legend className="font-display text-wine float-left mb-6 w-full text-4xl sm:text-5xl">
        {guest.name}
      </legend>
      <div className="grid min-w-0 gap-8">
        {parts.map((part) => (
          <fieldset
            key={part}
            aria-labelledby={`${guest.id}-${part}`}
            className="grid grid-cols-2 gap-2 sm:grid-cols-[1fr_11rem_11rem] sm:items-center"
          >
            <p id={`${guest.id}-${part}`} className="col-span-2 text-xl sm:col-span-1">
              {say.partNames[part]}
            </p>
            <Choice
              name={field(part)}
              value="Yes"
              defaultChecked={guest[part] === "Yes"}
              onChange={choose(part, true)}
            >
              {say.yes}
            </Choice>
            <Choice
              name={field(part)}
              value="No"
              defaultChecked={guest[part] === "No"}
              onChange={choose(part, false)}
            >
              {say.no}
            </Choice>
          </fieldset>
        ))}
        {comesToWedding && (
          <>
            {guest.age === "Adult" && (
              <fieldset>
                <legend className="font-display mb-4 text-3xl">{say.dinner}</legend>
                <div className="grid gap-3 sm:grid-cols-3">
                  {mains.map((main) => (
                    <Choice
                      key={main}
                      name={field("main")}
                      value={main}
                      defaultChecked={guest.dinner === main}
                      className="rounded-xl sm:flex-col sm:items-start sm:pb-5"
                    >
                      <span className="flex items-center gap-4 sm:block">
                        <Art
                          of={main}
                          className="size-24 shrink-0 sm:mx-auto sm:-mt-8 sm:mb-3 sm:size-auto sm:w-full sm:max-w-44"
                        />
                        <span>
                          <b className="font-display block text-2xl">{say.dinners[main].name}</b>
                          {say.dinners[main].about}
                        </span>
                      </span>
                    </Choice>
                  ))}
                </div>
              </fieldset>
            )}
            {guest.age === "Child" && (
              <p className="flex items-center gap-5 text-xl">
                <Art of="pasta" className="size-28 shrink-0" />
                {say.childDinner}
              </p>
            )}
            {guest.age === "Baby" && <p className="text-xl">{say.babyDinner}</p>}
            {busSeatsLeft > 0 || guest.bus ? (
              <label className="flex cursor-pointer items-start gap-4 py-1">
                <input
                  type="checkbox"
                  name={field("bus")}
                  defaultChecked={guest.bus}
                  className="accent-wine mt-1 size-7 shrink-0"
                />
                <span>
                  <b className="block text-xl">{say.bus}</b>
                  {busSeatsLeft > 0 && say.busAbout(busSeatsLeft)}
                </span>
              </label>
            ) : (
              <p>{say.busFull}</p>
            )}
          </>
        )}
        <label>
          <b className="block text-xl">{say.allergies}</b>
          {say.allergiesHint}
          <textarea
            name={field("allergies")}
            defaultValue={guest.allergies ?? ""}
            maxLength={500}
            rows={2}
            className="border-pine mt-3 block w-full rounded-xl border-2 p-4"
          />
        </label>
      </div>
    </fieldset>
  );
}

export function AnswerForm({
  invitation: initial,
  token,
  onSaved,
}: {
  invitation: Invitation;
  token: string;
  onSaved: () => void;
}) {
  // A loader refresh must not attach new versions to the answers already in the form.
  const [invitation] = useState(initial);
  const { language, guests, song, meeraPhone } = invitation;
  const say = words[language];
  const { run, pending, refused } = useAction(sendAnswers);

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const answer = await run(readAnswers(token, invitation, new FormData(form)));
    if (answer.ok && form.isConnected) onSaved();
  }

  const canCall = refused?.code === "closed" || refused?.code === "barn_full";
  return (
    <form onSubmit={submit}>
      {guests.map((guest) => (
        <GuestFields key={guest.id} guest={guest} invitation={invitation} disabled={pending} />
      ))}
      <label className="border-petal block border-t-4 py-10 lg:py-14">
        <span className="font-display text-wine text-4xl leading-tight">{say.song}</span>
        <span className="mt-3 block text-xl">{say.songHint}</span>
        <input
          name="song"
          disabled={pending}
          defaultValue={song ?? ""}
          maxLength={200}
          className="border-pine font-display mt-5 block w-full rounded-xl border-2 p-4 text-2xl"
        />
      </label>
      {refused && (
        <p role="alert" className="bg-poppy mb-6 rounded-xl p-5 text-xl text-white">
          {refused.message} {canCall && <a href={`tel:${meeraPhone}`}>{meeraPhone}</a>}
        </p>
      )}
      <button
        disabled={pending}
        className="bg-wine font-display hover:bg-fir disabled:bg-pine w-full cursor-pointer rounded-full px-10 py-5 text-2xl text-white disabled:cursor-wait sm:w-auto"
      >
        {pending ? say.sending : say.send}
      </button>
    </form>
  );
}
