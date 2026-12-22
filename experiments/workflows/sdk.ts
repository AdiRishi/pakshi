import {
  WorkflowEntrypoint,
  type WorkflowEvent,
  type WorkflowStep,
} from "cloudflare:workers"

type BookingActions = {
  requestReview(id: string): Promise<void>
  offerIfApproved(id: string, hours: number): Promise<"offered" | "closed">
}

type Context<Input> = {
  input: Input
  step: Pick<WorkflowStep, "do" | "waitForEvent" | "sleep" | "sleepUntil">
  site: { bookings: BookingActions }
}

export function defineWorkflow<Input>(
  run: (ctx: Context<Input>) => Promise<unknown>,
) {
  return class extends WorkflowEntrypoint<{ BOOKINGS: BookingActions }, Input> {
    run(event: WorkflowEvent<Input>, step: WorkflowStep) {
      return run({
        input: event.payload,
        step,
        site: { bookings: this.env.BOOKINGS },
      })
    }
  }
}
