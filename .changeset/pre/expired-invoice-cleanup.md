---
"@pakshi/cli": patch
---

Delete all invoices and credit notes on the night their retention ends. The nightly job handled 50 documents and failed when it deleted the files of more than 16 at once. On a busy site, buyers' names and addresses stayed longer than the business chose.
