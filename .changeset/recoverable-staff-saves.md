---
"@pakshi/cli": minor
---

Studio now asks the site what became of a save whose reply was lost, instead of guessing from a list. Stock adjustments, counts, transfers and deliveries, pickup locations, returns, cancelled parcels, exchanges and refund approvals say whether the earlier try was saved. Staff who changed a number since then see that, and nothing is added or refunded a second time.

**Duplicate** makes the whole copy in one step, with every translation and a product's prices. Trying again after a lost connection opens that copy, including what a colleague has written in it since. Copying a product now checks the same field permissions as writing one.

`stock.save_location` accepts an optional `once` key. Retrying with the same key and details returns the first answer, even if somebody has changed the location since. Deploying adds one column to the site's database. Sites built earlier keep working.
