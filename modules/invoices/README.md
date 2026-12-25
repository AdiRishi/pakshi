# Invoices

Makes invoices and credit notes for the shop and for payments. So far it has only its rules, which know no database: `src/rules`.

- **A document is a movement.** The seller's books say which pieces of a line moved, with their value and their tax. `documentLine` says what a document tells about them, and nothing changes a document afterwards. A mistake is corrected by a credit note and a new invoice.
- **Numbers go up by one.** A series belongs to one registration, one kind of document and one tax year. `numbered` gives the next number, and `taxYear` says which year a day belongs to.
- **Tax is in named parts,** such as CGST and SGST at 2.5% each. `byRate` adds up the parts of the same name and rate, for the totals of a document.
