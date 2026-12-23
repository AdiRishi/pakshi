---
"@pakshi/commerce": minor
"@pakshi/commerce-runtime": minor
"@pakshi/orders-runtime": patch
"@pakshi/cli": patch
---

Call `commerce.claimCart({ cartId, revision })` after sign-in to move an open guest basket with its delivery selection, discount and gift credit. Cart edits accept `undefined` for omitted fields. Pass `null` to remove a gift card.
