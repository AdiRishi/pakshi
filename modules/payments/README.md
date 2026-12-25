# Payments

Collects money for the site: one-off sales, paid bookings, bills, memberships that renew, changes of plan and refunds. The SDK's promises are in `packages/pakshi/src/features/payments.ts`.

## How it works

- **Rules first.** `src/rules` has every decision about money as a plain function: what a change of plan costs, what a refund gives back, when a renewal is tried again. They know no database and no provider.
- **One batch for each change.** `src/settling/arrive.ts` builds everything that happens when money arrives as one batch: the books, the records, access, the older plans, the event and the receipt. A batch starts with a check that the rows it was worked out from haven't changed. If they have, `again` works it out anew.
- **Providers answer questions.** A notice, a buyer who comes back and the clock all call `settle`, which asks the provider and acts on the answer. Running it twice changes nothing.
- **Names instead of memory.** `src/books/names.ts` makes the name of each checkout, charge and refund from what it is for. The same question after a crash or a restore gets the same answer.
- **The books.** `payments_holdings` says which payment has which money, and whose card it came from. Credit from an older plan moves there, so a refund finds its way back to the right card. For each paid attempt, what the provider keeps equals its holdings and the refunds that are still on their way.
- **The hourly comparison.** `src/notices/compare.ts` asks each provider what was paid since the last comparison. After a restore that time is as old as the backup, so it finds everything that the database forgot. No card is charged before it has run.

## Folders

| Folder                                         | What it does                                                      |
| ---------------------------------------------- | ----------------------------------------------------------------- |
| `contract`                                     | The calls of the site and of staff                                |
| `rules`                                        | Decisions without I/O                                             |
| `books`                                        | Tables, rows and names                                            |
| `starting`                                     | `payments.start`: the sale, the buyer, the held places            |
| `page`                                         | The payment page and the page for a subscription                  |
| `settling`                                     | What follows when money arrives, doesn't arrive, or can't be used |
| `renewing`                                     | Charges, links, the end of a plan                                 |
| `refunding`                                    | Refunds, disputes, records that go                                |
| `receipts`                                     | Events for the site and emails for the buyer                      |
| `notices`                                      | Webhooks, the comparison with providers, what a crash left behind |
| `staff`                                        | Lists, changes and the bookkeeper's file                          |
| `pretend`                                      | A bank for development and tests                                  |
| `provider`, `provider-tools`, `provider-cases` | What a provider is, and the tests that each one must pass         |

## Tests

`tests/unit` has the rules. `tests/integration` drives the engine through its calls and pages, with a real database, a pretend bank and a clock that moves. Three things there are unusual:

- `stopped-*.test.ts` lives through a story once for each single write and each question to the bank, stops the Worker right after it, and goes on. Everybody must end up with the same.
- `restore.test.ts` puts yesterday's database back while the bank remembers everything.
- `checkBooks` compares the bank's books with ours at the end of a story.

## Good to know

- An amount or a currency that differs from what was asked is never accepted. Staff see it.
- If the keys of a provider belong to another merchant account, sales that were opened on the old one wait, and staff are told to set the old keys again. Cards that the old account keeps aren't charged, and those buyers get a link.
- After a restore, somebody's money can be for a sale that the database never heard of. Staff see it with the buyer's address, and nothing is charged to that buyer without their approval.
- A cancellation that a restore forgot can't be found again, because no provider knows of it.
- mIPS can't say what was paid since a backup, and it can't refund. Staff are told what to do there.
- A provider by another author isn't supported yet. `payments.currencies` takes `stripe`, `razorpay` and `mips`.
