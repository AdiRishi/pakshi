---
"pakshi": patch
"@pakshi/cli": patch
"@pakshi/module": patch
---

Read money and decimal numbers in one way everywhere. Before, KWD `1.250` in a CSV file could become 1.25 or 1,250 dinars, depending on the importer and the character between the columns.

- `pakshi import` refuses a spreadsheet number that can mean two things, such as `1,250` or `1.250`, and a file that mixes `12.50` with `12,50`. Add `--number-locale en`, `de` or another locale to say how the file writes numbers. Use `en` for files exported from Studio. A dry run shows how each column was read. Product files with prices such as `1,250` worked before and now need the flag.
- Forms and actions read a typed amount in the language of the page, and no longer in that of the browser. Number inputs work the same in every language. Amounts as text in a webhook's JSON need a point and no other sign, as in `"12.50"`.
- Account pages show and read amounts in the language of the page.
- Studio keeps a number that it can't read and says what is wrong. Before, `12,50` in an English Studio became 1,250, and `12.345` was rounded.
- When staff set prices from an exchange rate, Studio refuses a rate that makes a price too large. A price that Studio can't read stays with its market and shows its mistake until somebody corrects it.
- `money.times` takes a factor in a text, as in `money.times(price, "0.9")`, and counts it exactly. `money.ratio(price, 1, 12)` is new, for a part of an amount with one rounding. Use them instead of a factor that JavaScript has already rounded, such as `1 / 12`. `money.times` with a number still works.
- Totals, refunds, invoices and tax are exact even where a sum on the way is too large for a JavaScript number. Two currencies never add up. Time that an unused plan pays for no longer loses a millisecond.
- Shippo's prices are read from their text. A price that is no number is refused.
- The sales report counts exchanged goods exactly. Before, a large exchange with returned pieces could stop the report from loading.
- A workflow refuses to start with an amount that is below zero, not whole, or in another currency than its field.
