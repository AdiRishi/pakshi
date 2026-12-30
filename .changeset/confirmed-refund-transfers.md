---
"@pakshi/cli": patch
---

The `money.payment` staff operation now returns confirmed transfers for approved refunds, including each transfer's reference, amount, date and original approval. A bank return keeps the first confirmation on file. Refunds marked complete by hand have no provider reference.
