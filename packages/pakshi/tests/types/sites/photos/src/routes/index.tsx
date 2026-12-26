import { createFileRoute } from "@tanstack/react-router";
import { ActionForm, Image } from "pakshi/react";

import { addSighting, listSightings } from "../sightings";

export const Route = createFileRoute("/")({ loader: () => listSightings(), component: Sightings });

function Sightings() {
  return (
    <main>
      <ActionForm action={addSighting}>
        {(form) => (
          <>
            <input {...form.field("photo")} aria-label="Photo" />
            <input {...form.field("species")} aria-label="Species" />
            <button disabled={form.pending}>Send</button>
          </>
        )}
      </ActionForm>
      {Route.useLoaderData().items.map(({ id, photo, species }) => (
        <figure key={id}>
          <Image image={photo} />
          <figcaption>{species}</figcaption>
        </figure>
      ))}
    </main>
  );
}
