import { WorkerEntrypoint, type RpcStub } from "cloudflare:workers"
import type { PaidCheckout, Records } from "./delivery.js"

export default class CourseSite extends WorkerEntrypoint {
  async weeklyReport(occurrence: string, data: RpcStub<Records>) {
    await data.createIfAbsent("reports", occurrence, { week: occurrence })
  }

  async checkoutPaid(checkout: PaidCheckout, data: RpcStub<Records>) {
    if (checkout.offer !== "guided-course") return
    await data.createIfAbsent("plans", checkout.id, {
      customerId: checkout.customerId,
      completedLessons: 0,
    })
  }
}
