import { createFileRoute } from "@tanstack/react-router";
import { useAction } from "pakshi/react";
import type { SubmitEvent } from "react";

import { openInvitation, reply } from "../reply";

const events = ["Mehndi", "Ceremony", "Reception"] as const;
const meals = ["Vegetarian", "Vegan", "Jain", "Everything"] as const;

export const Route = createFileRoute("/reply/$token")({
  loader: ({ params }) => openInvitation(params),
  component: Reply,
});

function Reply() {
  const { token } = Route.useParams();
  const { name, guests, replyBy, open } = Route.useLoaderData();
  const { run, pending, refused } = useAction(reply);

  function send(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const answers = guests.map(({ id }) => ({
      guestId: id,
      comesTo: events.filter((event) => form.get(`${id}:${event}`)),
      eats: meals.find((meal) => meal === form.get(`${id}:eats`)) ?? null,
    }));
    void run({ token, answers });
  }

  if (!open) return <p>We closed the list on {replyBy}. Please call us.</p>;
  return (
    <form onSubmit={send}>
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
      <button disabled={pending}>Send our answer</button>
      <p>{refused ? refused.message : `You can change this until ${replyBy}.`}</p>
    </form>
  );
}
