# Start checkout for a personal course

## Sub-features

Discover the recipient requirement, review the price and inspect the simulated payment.

## How to get to it (user POV)

Use the site's `review` helper on a basket containing a recording for a signed-in learner. Start with a guest and inspect the next step before supplying the learner.

## Driving it with Node

```bash
node --input-type=module <<'JS' | tee "$evidence/checkout.log"
import assert from "node:assert/strict"
import { shop } from "./dynamic-cart.mjs"
import { review } from "./example/src/dynamic.ts"
const site = shop()
const product = { id: "yoga", label: "Yoga", delivery: "personalAccess", amount: 2500 }
site.publish(product)
site.setCart(["yoga"])
const guest = await review(site.checkout, "basket")
console.log("Basket", product, "Guest", guest)
assert.deepEqual(guest, ["Sign in to continue"])
site.signIn("priya")
const quote = await review(site.checkout, "basket")
assert.equal(quote.dueNow, 2500)
const attempt = await site.checkout.start({ quote: quote.id })
assert.equal(attempt.status, "started")
const payment = site.payment(attempt.checkoutId)
console.log("Quote", quote, "Attempt", attempt, "Simulated payment", payment)
assert.equal(payment.dueNow, 2500)
assert.equal(payment.monthly, 0)
assert.equal(payment.lines[0].id, "yoga")
JS
```

## Gotchas

The basket ID is fixed and quotes expire after one minute. The sign-in is a supplied identity. The simulation records an intent and cannot settle money or issue real access.
