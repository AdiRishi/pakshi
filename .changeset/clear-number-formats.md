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
- `money.times` is exact for large amounts and long factors.
