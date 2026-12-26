# Invoices

Makes invoices and credit notes with consecutive numbers, for the shop and for payments. Staff say who issues them, and an accountant can find each rule of a country in `src/rules/countries.ts`.

## How it works

- **A document is frozen.** `issue` writes everything that it says into `content`: the seller, the buyer, the amounts, and also each word, such as the title and the names of the taxes. So a later version can move things on the page, and no document reads differently. A trigger refuses any change. A mistake is corrected with a credit note and a new invoice.
- **Numbers have no gaps.** `takeNumber` counts up in the transaction of whoever asks, so a sale that fails gives its number back. The tax year is a part of what stands before the number, so a new year begins a new series.
- **`once` names a document.** A job that runs twice gets the first one again.
- **Some have to wait.** `issue` answers `null` while nobody has said who issues, while copies are read back after a restore, or until staff have said which number comes next. The request stays in `invoices_owed`, and `catchUp` issues all of them in their order.
- **A credit note never takes back more than the invoices say.** The shop keeps books of its lines and names them. A seller without such books, as payments is, only says how much money goes back, and `linesGoingBack` works out the tax. The seller, the tax number and the place come from the invoice.
- **A number only goes up.** Staff can leave some out, and the activity log says who did.
- **The bucket has a copy.** `keep` puts the document and its PDF into `invoices/`, with the time of issue at the beginning of the name. After a rewind, `readBack` lists what came later and saves it again, before any new number is given. A backup that goes into a new site gets an empty bucket, which has a name of its own in `invoices/bucket`. Then nobody can know the numbers that buyers got since, and staff confirm the next one.

## The page and the PDF

`src/page` draws one HTML page from the frozen document. It loads nothing, so it looks the same on a phone, on paper and in the PDF. Cloudflare Browser Run prints it after the transaction, as a job. It knows Hindi and Arabic letters.

- On the paid plan, 10 hours of the browser are free each month, and then an hour costs $0.09. A document takes 0.1 to 0.3 seconds.
- At most 30 requests a second are answered on the paid plan, and one every 10 seconds on the free plan. The job is tried again.
- While it is down, the page works, emails go out with the link alone, and the button for the PDF leads back to the page with a sentence. Its job tries for hours, and after that once a night.
- A developer's computer and tests have `pretendPrinter`, which makes a PDF with one sentence.

## Add-ons

A module answers the hook `invoices.issued`, which runs in the transaction. It saves a job there and does the rest in it. If it says `registers: true`, the buyer can't open the document until the module has asked for `registered`, with the number and the code of the tax office. `tests/site.ts` has a pretend one.
