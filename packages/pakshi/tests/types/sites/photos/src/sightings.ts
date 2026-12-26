import { action, field, query } from "pakshi";

import { site } from "./site";

export const listSightings = query({
  signedIn: true,
  run: () => site.data.sightings.list({ limit: 50 }),
});

export const addSighting = action({
  signedIn: true,
  input: { photo: field.image(), species: field.text() },
  run: async ({ input }) => {
    await site.data.sightings.create(input);
  },
});
