import { collection, integer, media, select } from "pakshi";

import { walkIds } from "../audio-walks.ts";

/** The sound of each stop. Staff upload it, and `src/audio.server.ts` decides who may listen. */
export const recordings = collection({
  label: "Recordings",
  fields: {
    walk: select(walkIds, { label: "Audio walk", required: true }),
    stop: integer({ label: "Stop", description: "The first stop is 1.", required: true, min: 1 }),
    track: media({ label: "Recording", accept: ["audio/*"], private: true, required: true }),
  },
  unique: [["walk", "stop"]],
});
