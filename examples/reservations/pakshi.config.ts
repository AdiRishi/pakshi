import { defineSite, workflow } from "pakshi";

import { reservations } from "./src/site.ts";

type Decision = { "staff-decision": { approved: boolean } };

export default defineSite({
  modules: { places: reservations(2) },
  workflows: {
    booking: workflow<{ bookingId: string }, Decision>(),
    terms: workflow<{ bookingId: string }, Decision>(),
  },
});
