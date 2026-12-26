# Payments

Collects money for the site: one-off sales, paid bookings, bills, memberships that renew, changes of plan and refunds. The SDK's promises are in `packages/pakshi/src/features/payments.ts`.

## How it works

- **Rules first.** `src/rules` has every decision about money as a plain function: what a change of plan costs, what a refund gives back, when a renewal is tried again. They know no database and no provider.
- **One transaction for each change.** `src/settling/arrive.ts` does everything that happens when money arrives in one transaction: the books, the records, access, the older plans, the event and the receipt. If any of it is refused, nothing of it is saved. Nobody waits for a bank inside of one.
- **Providers answer questions.** A notice, a buyer who comes back and the clock all call `settle`, which asks the provider and acts on the answer. Running it twice changes nothing.
- **Names instead of memory.** `src/books/names.ts` makes the name of each checkout, charge and refund from what it is for. The same question after a crash or a restore gets the same answer.
- **The books.** `payments_holdings` says which payment has which money, and whose card it came from. Credit from an older plan moves there, so a refund finds its way back to the right card. For each paid attempt, what the provider keeps equals its holdings and the refunds that are still on their way.
- **Orders of the shop.** `sell` opens a payment for an order, with a line for each thing. The shop answers the hooks in `src/contract/index.ts`, and all but `receipt` run in the transaction of the payment: it keeps the things, delivers them, releases them or cancels the order. Things have their price for as long as they are kept. After that, the payment page leads back to the shop's own page.
- **Money by hand.** What staff took in cash or by bank transfer is an attempt with the provider `by_hand`, so receipts, invoices, refunds and the bookkeeper's file treat it like any other. A refund of it waits until staff say that they gave it back. If the money never came, `src/refunding/mistake.ts` takes it out again and makes the bill that takes its place.
- **Payouts.** Once a day, `src/notices/payouts.ts` reads what was in each payout to the owner's bank account. Nothing in the books depends on it. The bookkeeper's file puts it beside each line, as `src/rules/settled.ts` matches the two.
- **The nightly comparison.** `src/notices/compare.ts` asks each provider what was paid since the last comparison. After a restore that time is as old as the backup, so it finds everything that the database forgot. Before a card is charged, a payment page opens or a refund is worked out, Pakshi makes this comparison if the database was put back since the last one, by the mark in `pakshi_restores`. One run settles ten payments that the database forgot and leaves the rest to the next one, because Cloudflare limits the queries of a Worker.

## States

| Row          | States                                                                                                                                                                                                                     |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Payment      | `open` until somebody pays. `waiting` is the first payment of a plan that starts later. Then `processing`, and `paid` or `closed`. A payment that failed is `open` again with `failed_at`, or `closed` if it held a place. |
| Subscription | `waiting` for an older plan to end, `active`, and `ended` or `replaced`. `renews` says whether it was stopped.                                                                                                             |
| Attempt      | What was asked of a provider. `src/rules/attempts.ts` says what each state means, and which ones can still bring money. `look_at` only says when Pakshi looks next.                                                        |
| Refund       | Its `kind` says who gave the money back, and `cause` says why.                                                                                                                                                             |

`src/books/rows.ts` lists every reason why something closed or ended, and the tables check them. `src/books/tables.ts` says what each table is for.

## Words

- An **agreement** is what a buyer allows their bank to pay later. A **deal** is what they said yes to for a plan: which time it pays for, and which older plans stop.
- A **refund** is money that Pakshi gives back. What a provider reports, such as a dispute, was **taken back**.
- A **note** goes into the story that staff read. **News** goes to the site's code and the buyer. An **alert** stays in front of staff until somebody solves it.
- Money that arrived is counted or goes back, and never just stays. If something breaks while it is written down, staff get an alert, the clock tries again every few hours, and staff can give the money back (`money.give_back`).
- The books keep a note, an alert, a cause and a reason as values, never as a sentence. `src/books/story.ts` lists them, and `src/sentences.ts` says each of them in English and French when somebody reads it. Only a bank's or a provider's own words stay as they came.
- A **bill** is a payment that somebody owes: for a record that exists, or for the next period of a plan.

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
| `staff`                                        | What Studio shows and changes, and the bookkeeper's file          |
| `pretend`                                      | A bank for development and tests                                  |
| `provider`, `provider-tools`, `provider-cases` | What a provider is, and the tests that each one must pass         |
| `site-provider`                                | Providers by other authors, whose code runs in the site           |

## Tests

`tests/unit` has the rules. `tests/integration` drives the engine through its calls and pages, with a real database, a pretend bank and a clock that moves. Three things there are unusual:

- `stopped-*.test.ts` lives through a story once for each single write and each question to the bank, stops the Worker right after it, and goes on. Everybody must end up with the same.
- `restore.test.ts` puts yesterday's database back while the bank remembers everything.
- `checkBooks` compares the bank's books with ours at the end of a story.

## Good to know

- An amount or a currency that differs from what was asked is never accepted. A provider says what it has and what it gave back. `settle` compares the first with what was asked, and `sendRefund` the second. Staff see it. Once they have given a wrong amount back at the provider, the buyer can pay again.
- `first_price` counts only for somebody who has no plan that the new one takes over from. The credit for unused time is never more than the usual price, so a fee for joining stays paid.
- Test keys count as an account of their own, `test:<ID>`. Studio marks what was paid with them, and the bookkeeper's file leaves it out.
- An event from outside never starts a refund and never ends anything. If a bank or a provider's dashboard takes money, `src/refunding/taken-back.ts` writes down exactly that and tells staff. They cancel what was bought, give back the rest, or leave it. Until they decide, its plans are `paused`: they go on, also after the paid time, and nobody is charged or asked to pay. `src/refunding/decide.ts` does that. The time in between is free, and the next period begins with the decision.
- When the bank has decided about a dispute, the payment's page in Studio says how. If the owner won, the payment has its money again, and its plans renew as before. `took` in `payments_refunds` says which payments had it. It also says which refund of ours it stood for. The buyer doesn't have that money any more, so Pakshi sends that refund after all. What a person has cancelled in the meantime stays cancelled, and staff decide about the money.
- A buyer who stops a plan before the next period begins gets the money for it back, also when the bank was asked already. If they keep the plan after all, money that is still on its way counts again.
- One charge fails once, whoever says so first. A notice about a charge that failed already only makes Pakshi look whether the money came after all.
- Somebody who is signed in is known by their account only. The guest cookie of a browser says who somebody is until they sign in.
- The secret that Stripe signs its notices with stays out of backups. Pakshi makes a new one when a release goes live, and when it compares the books after a restore.
- The buyer never gets the same money twice. Before Pakshi sends a refund, it asks the provider what went back already. What somebody gave back there first counts for a refund of ours, of the same amount if there is one, and only the rest is new. `src/refunding/link.ts` does that. If staff had marked a refund as given back and another one of the same amount is still owed, it counts for the owed one, and Studio asks staff which one the provider gave back. If it was the marked one, `money.refund_was_marked` makes the other one owed again.
- The bookkeeper's file and `payments.all` have a refund once it is on its way or done. One that a bank refused is in them from the day when it went back.
- If the keys of a provider belong to another merchant account, sales that were opened on the old one wait, and staff are told to set the old keys again. Cards that the old account keeps aren't charged, and those buyers get a link.
- After a restore, somebody's money can be for a sale that the database never heard of. Staff see it with the buyer's address and what went back of it, and nothing is charged to that buyer without their approval. The alert finds the invoice of such a sale by its name at the provider, because invoices come back from the bucket.
- A cancellation that a restore forgot can't be found again, because no provider knows of it.
- mIPS can't say what was paid since a backup, and it can't refund. Staff are told what to do there.
- Staff see what a refund would do before they agree. `money.refund` takes back the `seen` of `money.prepare_refund`, and refuses if anything it was worked out from has changed.
- The lists for staff have an index for each filter. A page of 50 reads about 250 rows with 100,000 payments. Only a search reads more, at most each payment once.
- `payments.currencies` takes `stripe`, `razorpay`, `mips` and a provider by another author. The author's functions run in the site, as `provider:payments.<id>`. `site-provider` asks them and keeps the rules that an author can't be trusted to know: it looks again before it believes a no, and finds out whether the key is wrong.
- The Runtime keeps the keys of such a provider and sends them with each question. Their names begin with its `id`, so that it can't ask for the key of another company.
