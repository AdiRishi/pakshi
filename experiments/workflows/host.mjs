import { WorkerEntrypoint } from "cloudflare:workers"
import {
  createDynamicWorkflowEntrypoint,
  wrapWorkflowBinding,
} from "@cloudflare/dynamic-workflows"
export { DynamicWorkflowBinding } from "@cloudflare/dynamic-workflows"

export { BookingActions } from "./actions.mjs"
export const DynamicWorkflow = createDynamicWorkflowEntrypoint(
  async ({ env, metadata, ctx }) => {
    const { scope, release } = metadata
    const key = scope + "/" + release
    const script = env.LOADER.get(key, async () => {
      const artifact = await env.CODE.get(key)
      if (!artifact) throw new Error("Workflow release unavailable")
      return {
        compatibilityDate: "2026-12-01",
        mainModule: "flow.js",
        modules: { "flow.js": await artifact.text() },
        globalOutbound: null,
        env: { BOOKINGS: ctx.exports.BookingActions({ props: { scope } }) },
      }
    })
    return script.getEntrypoint("BookingFlow")
  },
)

export default class Host extends WorkerEntrypoint {
  #key(bookingId) {
    return this.ctx.props.scope + "-" + bookingId
  }

  async start(bookingId) {
    const { scope, release } = this.ctx.props
    const workflow = wrapWorkflowBinding({ scope, release })
    const instance = await workflow.create({
      id: this.#key(bookingId),
      params: { bookingId },
    })
    return await instance.id
  }

  async wake(bookingId) {
    const run = await this.env.WORKFLOWS.get(this.#key(bookingId))
    await run.sendEvent({ type: "staff-decision", payload: {} })
  }

  async status(bookingId) {
    const run = await this.env.WORKFLOWS.get(this.#key(bookingId))
    return run.status()
  }
}
