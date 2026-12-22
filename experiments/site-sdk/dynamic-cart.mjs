import { rules } from "./example/checkout.ts"
import { store } from "./example/src/offers.ts"

export function shop({
  mixedBilling = false,
  features = store.features,
  now = Date.now,
} = {}) {
  const products = new Map()
  const quotes = new Map()
  const charges = new Map()
  const cart = {
    id: "basket",
    items: [],
    version: 0,
    delivery: null,
    accepted: false,
  }
  let signedIn = null

  function publish({ id, label, delivery, amount }) {
    if (!Object.hasOwn(rules, delivery))
      throw new Error("Unknown delivery rule")
    const missing = rules[delivery].needs.filter((need) => !features[need])
    if (missing.length) throw new Error("Missing " + missing.join(", "))
    if (!Number.isSafeInteger(amount) || amount < 0)
      throw new TypeError("Invalid price")
    const previous = products.get(id)
    // A price change preserves a binding quote. A new fulfilment rule changes the purchase.
    const revision =
      previous?.delivery === delivery
        ? previous.revision
        : (previous?.revision ?? 0) + 1
    products.set(id, { id, label, delivery, amount, revision })
  }

  async function prepare({ cartId }) {
    const items = cart.items.map((id) => products.get(id))
    if (
      cart.accepted ||
      cart.id !== cartId ||
      !items.length ||
      items.includes(undefined)
    )
      return { status: "blocked", reason: "unavailable" }
    const modes = new Set(items.map((item) => rules[item.delivery].mode))
    if (modes.size > 1 && !mixedBilling)
      return { status: "blocked", reason: "unsupportedCombination" }
    const roles = [
      ...new Set(
        items.map((item) => rules[item.delivery].customerField).filter(Boolean),
      ),
    ]
    const physical = items.filter((item) => item.delivery === "shipment")
    const requirements = []
    if (roles.length && !signedIn) requirements.push({ kind: "signIn", roles })
    if (physical.length && !cart.delivery)
      requirements.push({
        kind: "delivery",
        items: physical.map((item) => item.label),
      })
    if (requirements.length) return { status: "incomplete", requirements }

    const quote = { id: crypto.randomUUID(), dueNow: 0, monthly: 0 }
    for (const item of items) {
      quote.dueNow += item.amount
      if (rules[item.delivery].mode === "recurring")
        quote.monthly += item.amount
    }
    quotes.set(quote.id, {
      version: cart.version,
      customer: signedIn,
      items,
      quote: { ...quote },
      expires: now() + 60000,
    })
    return { status: "ready", quote }
  }

  async function start({ quote }) {
    const snapshot = quotes.get(quote)
    if (!snapshot || snapshot.customer !== signedIn) return { status: "review" }
    if (snapshot.accepted) return snapshot.accepted
    if (
      cart.accepted ||
      snapshot.version !== cart.version ||
      snapshot.expires <= now() ||
      snapshot.items.some(
        (item) => item.revision !== products.get(item.id)?.revision,
      )
    )
      return { status: "review" }
    snapshot.accepted = { status: "started", checkoutId: crypto.randomUUID() }
    charges.set(snapshot.accepted.checkoutId, {
      dueNow: snapshot.quote.dueNow,
      monthly: snapshot.quote.monthly,
      lines: snapshot.items.map(({ id, delivery, amount }) => ({
        id,
        delivery,
        amount,
      })),
    })
    cart.accepted = true
    return snapshot.accepted
  }

  return {
    publish,
    payment: (checkoutId) => structuredClone(charges.get(checkoutId)),
    setCart(items) {
      cart.items = [...items]
      cart.delivery = null
      cart.version++
    },
    signIn(customer) {
      signedIn = customer
    },
    deliverTo(address) {
      cart.delivery = address
      cart.version++
    },
    checkout: { prepare, start },
  }
}
