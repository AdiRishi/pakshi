import { WorkerEntrypoint } from "cloudflare:workers"
import type DiscountHandler from "./discount.js"

export type QuoteInput = { customerId: string; quantity: number }
type Snapshot = QuoteInput & { version: number; unitPrice: number }
type Env = { DB: D1Database; SITE: Service<DiscountHandler> }

export default class Pricing extends WorkerEntrypoint<Env> {
  async quote(cartId: string) {
    const cart = await this.env.DB.prepare(
      "SELECT customerId, quantity, version, unitPrice FROM carts WHERE id = ?",
    )
      .bind(cartId)
      .first<Snapshot>()
    if (!cart) return { kind: "missing" } as const

    const { customerId, quantity, unitPrice, version } = cart
    const discount = await this.env.SITE.discount({ customerId, quantity })
    if (
      discount !== null &&
      (!Number.isInteger(discount.percentOff) ||
        discount.percentOff <= 0 ||
        discount.percentOff >= 100 ||
        typeof discount.label !== "string" ||
        !discount.label.trim())
    ) {
      throw new Error("Invalid discount")
    }
    const subtotal = quantity * unitPrice
    const total =
      subtotal - Math.round((subtotal * (discount?.percentOff ?? 0)) / 100)
    const label = discount?.label ?? null
    const id = crypto.randomUUID()
    const saved = await this.env.DB.prepare(
      `INSERT INTO quotes (id, cart, version, total, label)
       SELECT ?, id, version, ?, ? FROM carts
       WHERE id = ? AND version = ? AND accepted IS NULL RETURNING id`,
    )
      .bind(id, total, label, cartId, version)
      .first()
    if (!saved) return { kind: "changed" } as const
    return { kind: "quoted", id, total, label } as const
  }

  async revise(cartId: string, quantity: number) {
    const saved = await this.env.DB.prepare(
      "UPDATE carts SET quantity = ?, version = version + 1 WHERE id = ? AND accepted IS NULL RETURNING id",
    )
      .bind(quantity, cartId)
      .first()
    return saved !== null
  }

  async start(id: string) {
    const accepted = await this.env.DB.prepare(
      `UPDATE carts SET accepted = ?
       WHERE (accepted IS NULL OR accepted = ?)
       AND (id, version) = (SELECT cart, version FROM quotes WHERE id = ?)
       RETURNING (SELECT total FROM quotes WHERE id = ?) AS total`,
    )
      .bind(id, id, id, id)
      .first<{ total: number }>()
    if (!accepted) return { kind: "changed" } as const
    return { kind: "ready", attempt: id, total: accepted.total } as const
  }
}
