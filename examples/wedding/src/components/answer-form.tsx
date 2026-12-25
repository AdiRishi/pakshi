import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState, type ReactNode, type SubmitEvent } from "react";

import { sendAnswers } from "../calls";
import type { Invitation } from "../invitation";
import { mains, type Part } from "../wedding";
import { words } from "../words";

type Guest = Invitation["guests"][number];
type Problem = keyof (typeof words)["en"]["problems"];

function Choice({
  children,
  className = "",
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
      className={`border-plum has-checked:bg-sun relative flex min-h-13 cursor-pointer items-center gap-3 rounded-2xl border-2 px-4 py-2 has-focus-visible:outline-3 has-focus-visible:outline-offset-3 ${className}`}
    >
      <input type="radio" required className="accent-plum size-5 shrink-0" {...input} />
      <span>{children}</span>
    </label>
  );
}

function GuestFields({ guest, invitation }: { guest: Guest; invitation: Invitation }) {
  const { language, parts, busSeatsLeft } = invitation;
  const say = words[language];
  const [comesToWedding, setComesToWedding] = useState(guest.wedding === "Yes");
  const field = (name: Part | "main" | "bus" | "allergies") => `${guest.id}.${name}`;
  const choose = (part: Part, comes: boolean) =>
    part === "wedding" ? () => setComesToWedding(comes) : undefined;

  return (
    <fieldset className="border-plum border-t-2 py-8">
      <legend className="float-left mb-4 w-full text-3xl">{guest.name}</legend>
      <input type="hidden" name="guest" value={guest.id} />
      <div className="clear-both grid gap-6">
        {parts.map((part) => (
          <fieldset
            key={part}
            aria-labelledby={`${guest.id}-${part}`}
            className="grid grid-cols-2 gap-2 sm:grid-cols-[1fr_10rem_10rem] sm:items-center"
          >
            <p id={`${guest.id}-${part}`} className="col-span-2 font-bold sm:col-span-1">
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
                <legend className="mb-2 text-xl">{say.dinner}</legend>
                <div className="grid gap-2">
                  {mains.map((main) => (
                    <Choice
                      key={main}
                      name={field("main")}
                      value={main}
                      defaultChecked={guest.dinner === main}
                    >
                      <b className="block">{say.dinners[main].name}</b>
                      {say.dinners[main].about}
                    </Choice>
                  ))}
                </div>
              </fieldset>
            )}
            {guest.age === "Child" && <p>{say.childDinner}</p>}
            {guest.age === "Baby" && <p>{say.babyDinner}</p>}
            {busSeatsLeft > 0 || guest.bus ? (
              <label className="flex cursor-pointer items-start gap-3 py-1">
                <input
                  type="checkbox"
                  name={field("bus")}
                  defaultChecked={guest.bus}
                  className="accent-plum mt-1 size-6 shrink-0"
                />
                <span>
                  <b className="block">{say.bus}</b>
                  {busSeatsLeft > 0 && say.busAbout(busSeatsLeft)}
                </span>
              </label>
            ) : (
              <p>{say.busFull}</p>
            )}
          </>
        )}
        <label>
          <b className="block">{say.allergies}</b>
          {say.allergiesHint}
          <textarea
            name={field("allergies")}
            defaultValue={guest.allergies ?? ""}
            maxLength={500}
            rows={2}
            className="border-plum mt-2 block w-full rounded-xl border-2 p-3"
          />
        </label>
      </div>
    </fieldset>
  );
}

export function AnswerForm({
  invitation,
  token,
  onSaved,
}: {
  invitation: Invitation;
  token: string;
  onSaved: () => void;
}) {
  const { language, guests, song, meeraPhone } = invitation;
  const say = words[language];
  const router = useRouter();
  const send = useServerFn(sendAnswers);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<Problem>();

  async function save(form: FormData) {
    const result = await send({ data: form });
    await router.invalidate({ sync: true });
    if (result === "saved") onSaved();
    else setProblem(result);
  }

  // React empties a form after its `action`, and after a problem the answers must still be there.
  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setSending(true);
    setProblem(undefined);
    save(new FormData(event.currentTarget))
      .catch(() => setProblem("offline"))
      .finally(() => setSending(false));
  }

  const text = problem && say.problems[problem];
  return (
    <form method="post" onSubmit={submit}>
      <input type="hidden" name="token" value={token} />
      {guests.map((guest) => (
        <GuestFields key={guest.id} guest={guest} invitation={invitation} />
      ))}
      <label className="border-plum block border-t-2 py-8">
        <span className="font-display text-2xl">{say.song}</span>
        <span className="block">{say.songHint}</span>
        <input
          name="song"
          defaultValue={song ?? ""}
          maxLength={200}
          className="border-plum mt-3 block w-full rounded-xl border-2 p-3"
        />
      </label>
      {text && (
        <p role="alert" className="bg-ember mb-6 rounded-xl p-4 text-white">
          {text instanceof Function ? text(meeraPhone) : text}
        </p>
      )}
      <button
        disabled={sending}
        className="bg-plum font-display hover:bg-dusk disabled:bg-heather w-full cursor-pointer rounded-2xl px-8 py-4 text-2xl text-white disabled:cursor-wait sm:w-auto"
      >
        {sending ? say.sending : say.send}
      </button>
    </form>
  );
}
