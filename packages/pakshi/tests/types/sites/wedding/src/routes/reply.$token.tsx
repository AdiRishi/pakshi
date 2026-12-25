import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

import { openInvitation, reply } from "../reply";

const events = ["Mehndi", "Ceremony", "Reception"] as const;
const meals = ["Vegetarian", "Vegan", "Jain", "Everything"] as const;

export const Route = createFileRoute("/reply/$token")({
  loader: ({ params }) => openInvitation({ data: params }),
  component: Reply,
});

function Reply() {
  const { token } = Route.useParams();
  const { name, guests, replyBy, open } = Route.useLoaderData();
  const [result, setResult] = useState<"saved" | "closed">();

  async function send(form: FormData) {
    const answers = guests.map(({ id }) => ({
      id,
      comesTo: events.filter((event) => form.get(`${id}:${event}`)),
      eats: meals.find((meal) => meal === form.get(`${id}:eats`)) ?? null,
    }));
    setResult(await reply({ data: { token, answers } }));
  }

  if (!open || result === "closed") return <p>We closed the list on {replyBy}. Please call us.</p>;
  return (
    <form action={send}>
      <h1>{name}</h1>
      {guests.map((guest) => (
        <fieldset key={guest.id}>
          <legend>{guest.name}</legend>
          {events.map((event) => (
            <label key={event}>
              <input
                type="checkbox"
                name={`${guest.id}:${event}`}
                defaultChecked={guest.comesTo?.includes(event)}
              />{" "}
              {event}
            </label>
          ))}
          <select name={`${guest.id}:eats`} defaultValue={guest.eats ?? ""} aria-label="Food">
            <option value="">Choose a meal</option>
            {meals.map((meal) => (
              <option key={meal}>{meal}</option>
            ))}
          </select>
        </fieldset>
      ))}
      <button>Send our answer</button>
      {result === "saved" && <p>Thank you! You can change this until {replyBy}.</p>}
    </form>
  );
}
