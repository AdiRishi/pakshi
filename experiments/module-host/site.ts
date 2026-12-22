import { WorkerEntrypoint, type RpcStub } from "cloudflare:workers"
import type { ContactForm } from "./runtime.js"

export default class Site extends WorkerEntrypoint {
  compute(action: string, field: string | null) {
    const value: unknown = field === null ? null : JSON.parse(field)
    switch (action) {
      case "scoreAssessment": {
        if (!Array.isArray(value) || value.length !== 2)
          throw new Error("Expected two answers")
        const [first, second] = value
        if (typeof first !== "number" || typeof second !== "number")
          throw new Error("Expected numbers")
        return 2 * first + second
      }
      case "myBooking":
        return typeof value === "string" ? value : "pending"
      default:
        throw new Error("Unexpected action")
    }
  }

  async receive(id: string, message: string, form: RpcStub<ContactForm>) {
    const status = await form.submit(id, message)
    let canRead = true
    try {
      // @ts-expect-error Test that the deployed RPC object also denies inbox reads.
      await form.list()
    } catch {
      canRead = false
    }
    return { status, canRead, hasDatabase: "DB" in this.env }
  }
}
