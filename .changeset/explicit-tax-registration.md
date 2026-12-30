---
"@pakshi/cli": patch
"pakshi": patch
---

Studio asks whether the shop collects tax in the country of the business address. Changing the address or retrying a rate lookup leaves registrations intact.

Update the SDK and Runtime together. The invoice country response now includes `taxNumber.neededForPayments` so editors can ask for a required number even when the shop collects nowhere.
