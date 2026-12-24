import { defineWorkflow } from "pakshi/workflow";
import { z } from "zod";

import site from "../../pakshi.config.js";

const hours = 48;

export default defineWorkflow({
  site,
  input: z.strictObject({ bookingId: z.string().min(1) }),
  async run({ input, step }) {
    const decision = await step.waitForEvent<{ approved: boolean }>("Choose a date", {
      type: "staff-decision",
      timeout: "7 days",
    });
    return { bookingId: input.bookingId, hours: decision.payload.approved === true ? hours : null };
  },
});
