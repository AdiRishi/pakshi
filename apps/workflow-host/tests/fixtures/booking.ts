import { connect, defineSiteModule } from "@repo/sdk-client";
import { createWorkflow } from "@repo/workflow-protocol/definition";
import { z } from "zod";

declare const PAYMENT_HOURS: number;

const bookings = defineSiteModule({
  id: "bookings",
  runtime: "@walks/bookings",
  options: {},
  client: ({ invoke }) => ({
    async quote(bookingId: string) {
      return z.int().parse(await invoke("quote", { bookingId }));
    },
    async offerIfApproved(bookingId: string, decisionId: string, cents: number, hours: number) {
      return z
        .boolean()
        .parse(await invoke("offerIfApproved", { bookingId, decisionId, cents, hours }));
    },
  }),
});

export default createWorkflow({
  connect: (binding) => ({ bookings: bookings.client(connect(binding, bookings.id)) }),
  input: z.strictObject({ bookingId: z.string() }),
  async run({ input, step, site }) {
    const cents = await step.do("Read agreed quote", () => site.bookings.quote(input.bookingId));
    const decision = await step.waitForEvent<{ decisionId: string }>("Choose a date", {
      type: "staff-decision",
      timeout: "7 days",
    });
    return step.do("Offer payment if still approved", () =>
      site.bookings.offerIfApproved(
        input.bookingId,
        decision.payload.decisionId,
        cents,
        PAYMENT_HOURS,
      ),
    );
  },
});
