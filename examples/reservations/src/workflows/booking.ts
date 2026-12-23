import { defineWorkflow } from "pakshi/workflow";
import { z } from "zod";

import { reservations } from "../site.js";

const hours = 48;

export default defineWorkflow({
  site: { modules: { places: reservations(2) } },
  input: z.strictObject({ bookingId: z.string().min(1) }),
  async run({ input, step, site }) {
    const decision = await step.waitForEvent<{ approved: boolean }>("Choose a date", {
      type: "staff-decision",
      timeout: "7 days",
    });
    if (decision.payload.approved !== true) return { status: "declined", hours: null };
    const status = await step.do("Reserve the seat if available", () =>
      site.places.reserve(input.bookingId),
    );
    return { status, hours: status === "reserved" ? hours : null };
  },
});
