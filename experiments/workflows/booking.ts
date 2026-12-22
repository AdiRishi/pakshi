import { defineWorkflow } from "./sdk.js"

declare const PAYMENT_WINDOW_HOURS: number

export const BookingFlow = defineWorkflow<{ bookingId: string }>(
  async ({ input, step, site }) => {
    await step.do("Request staff review", () =>
      site.bookings.requestReview(input.bookingId),
    )
    await step.waitForEvent("Wait for a decision", {
      type: "staff-decision",
      timeout: "48 hours",
    })
    return step.do("Offer payment if approved", () =>
      site.bookings.offerIfApproved(input.bookingId, PAYMENT_WINDOW_HOURS),
    )
  },
)
