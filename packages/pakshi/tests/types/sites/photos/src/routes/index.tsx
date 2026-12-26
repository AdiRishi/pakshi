import { createFileRoute, useRouter } from "@tanstack/react-router";
import { createServerFn, useServerFn } from "@tanstack/react-start";
import { Image } from "pakshi/react";
import { z } from "zod";

import { site } from "../site";

const listSightings = createServerFn().handler(async () => {
  await site.accounts.require();
  return site.data.sightings.list({ limit: 50 });
});

const sighting = z.object({ photo: z.file().max(10_000_000), species: z.string().min(1) });

const addSighting = createServerFn({ method: "POST" })
  .validator((form: FormData) => sighting.parse(Object.fromEntries(form)))
  .handler(async ({ data }) => {
    await site.data.sightings.create(data);
  });

export const Route = createFileRoute("/")({ loader: () => listSightings(), component: Sightings });

function Sightings() {
  const { items } = Route.useLoaderData();
  const router = useRouter();
  const add = useServerFn(addSighting);
  return (
    <main>
      <form action={(data) => add({ data }).then(() => router.invalidate())}>
        <input type="file" name="photo" accept="image/*" required aria-label="Photo" />
        <input name="species" required aria-label="Species" />
        <button>Send</button>
      </form>
      {items.map(({ id, photo, species }) => (
        <figure key={id}>
          <Image image={photo} />
          <figcaption>{species}</figcaption>
        </figure>
      ))}
    </main>
  );
}
