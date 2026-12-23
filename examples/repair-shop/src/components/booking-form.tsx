import { Link, useHydrated } from "@tanstack/react-router";
import { type ReactNode, useRef } from "react";

import { formatDay } from "../days";
import { formatPounds } from "../money";
import { bookingDetails } from "../repairs";
import { type Booking, bookRepair } from "../site.functions";

const fieldNames = ["serviceId", "bike", "problem", "dropOffOn", "phone"] as const;

type FieldName = (typeof fieldNames)[number];

const problems = {
  serviceId: "Choose a service.",
  bike: "Tell us the make, model or colour in 2 to 80 characters.",
  problem: "Describe the problem in 5 to 1,000 characters.",
  dropOffOn: "Choose a drop-off day.",
  phone: "Enter a phone number we can call.",
} satisfies Record<FieldName, string>;

export interface Draft {
  /** Someone else who signs in on this page starts again. */
  riderId: string;
  fields: Record<FieldName, string>;
  invalid: readonly FieldName[];
  submission:
    | { status: "editing" | "conflict" | "invalid" }
    | { status: "sending" | "retry"; booking: Booking };
}

export function newDraft(riderId: string, serviceId = ""): Draft {
  return {
    riderId,
    fields: { serviceId, bike: "", problem: "", dropOffOn: "", phone: "" },
    invalid: [],
    submission: { status: "editing" },
  };
}

const notices = {
  conflict: "We could not confirm this booking. Check My repairs before you book again.",
  invalid: "That service or day is no longer available. Reload the page and choose again.",
  retry:
    "We lost the connection, so your booking may have arrived. Send it again and we will only book you in once.",
};

interface BookingFormProps {
  services: readonly { id: string; data: { name: string; price: number } }[];
  days: readonly string[];
  draft: Draft;
  onChange: (draft: Draft) => void;
  onBooked: () => Promise<void>;
  onSessionEnded: () => Promise<void>;
}

export function BookingForm({
  services,
  days,
  draft,
  onChange,
  onBooked,
  onSessionEnded,
}: BookingFormProps) {
  const hydrated = useHydrated();
  const form = useRef<HTMLFormElement>(null);
  const { fields, invalid, submission } = draft;
  const { status } = submission;
  const locked = status === "sending" || status === "retry";
  const notice = status === "editing" || status === "sending" ? undefined : notices[status];

  function send(booking: Booking) {
    const settle = (settled: Draft["submission"]) =>
      onChange({ ...draft, invalid: [], submission: settled });
    settle({ status: "sending", booking });
    bookRepair({ data: booking })
      .then((reply) => {
        if (reply === "saved") return onBooked();
        if (reply === "signed-out") {
          // The first try may have been saved, so a retry has to keep its key.
          settle(status === "retry" ? { status: "retry", booking } : { status: "editing" });
          return onSessionEnded();
        }
        settle({ status: reply === "missing" ? "invalid" : reply });
      })
      .catch(() => settle({ status: "retry", booking }));
  }

  function submit() {
    if (submission.status === "sending") return;
    if (submission.status === "retry") return send(submission.booking);
    const service = services.find(({ id }) => id === fields.serviceId);
    const details = bookingDetails.safeParse(fields);
    if (!service || !details.success) {
      const wrong = new Set(details.error?.issues.map(({ path }) => path[0]));
      const names = fieldNames.filter(
        (name) => wrong.has(name) || (name === "serviceId" && !service),
      );
      onChange({ ...draft, invalid: names, submission: { status: "editing" } });
      form.current?.querySelector<HTMLElement>(`[name="${names[0]}"]`)?.focus();
      return;
    }
    send({
      ...details.data,
      key: crypto.randomUUID(),
      expectedRiderId: draft.riderId,
      serviceId: service.id,
      serviceName: service.data.name,
    });
  }

  function control(name: FieldName) {
    const wrong = invalid.includes(name);
    return {
      name,
      "aria-invalid": wrong,
      "aria-describedby": wrong ? `${name}-problem` : undefined,
      onChange: (event: { target: { value: string } }) =>
        onChange({
          ...draft,
          fields: { ...fields, [name]: event.target.value },
          invalid: invalid.filter((other) => other !== name),
          submission: { status: "editing" },
        }),
    };
  }

  const problem = (name: FieldName) =>
    invalid.includes(name) && (
      <p id={`${name}-problem`} className="text-signal mt-2 font-medium">
        {problems[name]}
      </p>
    );

  return (
    <form
      ref={form}
      method="post"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <fieldset disabled={locked} className="grid gap-8">
        <Labelled name="serviceId" label="What does it need?" problem={problem("serviceId")}>
          <select
            id="serviceId"
            {...control("serviceId")}
            value={fields.serviceId}
            className="field"
          >
            <option value="">Choose a service</option>
            {services.map(({ id, data }) => (
              <option key={id} value={id}>
                {data.name}, from {formatPounds(data.price)}
              </option>
            ))}
          </select>
        </Labelled>
        <Labelled name="bike" label="Your bike" problem={problem("bike")}>
          <input
            id="bike"
            {...control("bike")}
            value={fields.bike}
            maxLength={80}
            placeholder="Green Dawes Galaxy"
            className="field"
          />
        </Labelled>
        <Labelled name="problem" label="What’s wrong with it?" problem={problem("problem")}>
          <textarea
            id="problem"
            {...control("problem")}
            value={fields.problem}
            maxLength={1000}
            rows={4}
            className="field"
          />
        </Labelled>
        <fieldset>
          <legend className="text-lg font-semibold">When will you drop it off?</legend>
          <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-5">
            {days.map((day) => (
              <label key={day} className="day">
                <input
                  type="radio"
                  {...control("dropOffOn")}
                  value={day}
                  checked={fields.dropOffOn === day}
                />
                {formatDay(day, { weekday: "short" })}
                <span className="block font-bold">
                  {formatDay(day, { day: "numeric", month: "short" })}
                </span>
              </label>
            ))}
          </div>
          {problem("dropOffOn")}
        </fieldset>
        <Labelled name="phone" label="Phone number" problem={problem("phone")}>
          <p className="text-slate mt-1">We call this number with your estimate.</p>
          <input
            id="phone"
            type="tel"
            autoComplete="tel"
            {...control("phone")}
            value={fields.phone}
            maxLength={30}
            className="field"
          />
        </Labelled>
      </fieldset>
      <div aria-live="polite">
        {notice && (
          <p className="bg-mist mt-8 rounded-md p-4 font-medium">
            {notice}
            {status === "conflict" && (
              <>
                {" "}
                <Link to="/repairs" className="link">
                  My repairs
                </Link>
              </>
            )}
          </p>
        )}
      </div>
      {status !== "conflict" && (
        <button
          type="submit"
          className="button mt-8 w-full sm:w-auto"
          disabled={!hydrated || status === "sending"}
        >
          {status === "sending"
            ? "Booking your repair"
            : status === "retry"
              ? "Send again"
              : "Book this repair"}
        </button>
      )}
    </form>
  );
}

interface LabelledProps {
  name: FieldName;
  label: string;
  problem: ReactNode;
  children: ReactNode;
}

function Labelled({ name, label, problem, children }: LabelledProps) {
  return (
    <div>
      <label htmlFor={name} className="text-lg font-semibold">
        {label}
      </label>
      {children}
      {problem}
    </div>
  );
}
