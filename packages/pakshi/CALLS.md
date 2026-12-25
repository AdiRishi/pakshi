# What the site and the Runtime ask each other

This is for the people who build the Runtime's modules. `CallMessage`, `HandleMessage` and the wire form of values are in `packages/definition/src/wire.ts`.

These rules hold for every table:

- Types such as `Payment` are the public ones in `src/`. Inside them, dates, money, pictures, files, private links and formatted text have their wire form, such as `{ "$date": "..." }`.
- Every property of an input is always there. What the site's code left out is `null`.
- A collection has the name it has in the definition. For an extension that is `pakshi-seats/tickets`, in inputs and in answers. The SDK removes the first part before the extension's code sees it.
- `Opens` is `{ [collection]: id | id[] | "all" }`. `OneRecord` is `{ [collection]: id }` with one collection.
- A call that needs an account refuses with the code `signed_out` when nobody is signed in. The SDK then sends the visitor to the sign-in page and back. `site.data.x.mine` and `payments.start` rely on it.
- `payments.start` refuses with `cannot_pay` when the owner hasn't given the keys of the payment provider yet. It saves nothing then.
- `visitor` is `null` in a handler. The SDK stops calls that need a visitor there, with advice.

## Calls from the site

### Data

The inputs and outputs are in `modules/data/src/contract`. Three things that the types there don't say:

- `data.get` for a `single()` has the collection's name as `id`. Answer the defaults before staff first publish it, and in a language in which they haven't, what all languages share with the defaults of the rest. Answer `null` only if a required field has no default, and the SDK names that field.
- `data.write` with an `upsert` has a new `id` for the case that there is no record yet.
- `mine` with `include: ["account"]` names the owner of a record.

### Accounts and access

| Call               | Input                                                                        | Output                                                   |
| ------------------ | ---------------------------------------------------------------------------- | -------------------------------------------------------- |
| `accounts.current` | `{}`                                                                         | `Account` with the site's fields, or `null`              |
| `accounts.get`     | `{ by: { id } }` or `{ by: { email } }`                                      | `Account` or `null`                                      |
| `accounts.page`    | `{ where, limit, cursor }`                                                   | `{ items: Account[], nextCursor }`, the newest first     |
| `accounts.add`     | `{ person: { email, name?, ...fields }, invite }`                            | `Account`. An account that exists comes back unchanged   |
| `accounts.update`  | `{ id, changes: { name?, ...fields } }`, where a number can be `{ add }`     | `Account`                                                |
| `access.has`       | `{ collection, id, accountId }`. Without `accountId` it is about the visitor | `boolean`, and `false` for a visitor who isn't signed in |
| `access.holders`   | `{ collection, cursor }`                                                     | `{ items: Holder[], nextCursor }`                        |
| `access.give`      | `{ accountId, opens: Opens, until }`                                         | nothing                                                  |
| `access.end`       | `{ accountId, opens: Opens }`                                                | nothing                                                  |

### Payments

| Call                     | Input                                                                                                                                                                   | Output                                                                 |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `payments.start`         | `{ title, amount, returnTo, cameFrom, buyer: { name, email }, metadata, creates: { [collection]: values[] }, opens: Opens, until, every, first, for: OneRecord, once }` | `{ id, url }`                                                          |
| `payments.get`           | `{ id }`                                                                                                                                                                | `Payment` or `null`                                                    |
| `payments.list`          | `{ record: OneRecord }`                                                                                                                                                 | `PaidFor[]`, without `opens` and what follows it if somebody else paid |
| `payments.all`           | `{ from, until, accountId, cursor }`, for one page                                                                                                                      | `{ items: ArrivedPayment[], nextCursor }`                              |
| `payments.bills`         | `{ record: OneRecord }`                                                                                                                                                 | `OpenBill[]`                                                           |
| `payments.refund`        | `{ payment, record: OneRecord, amount, keep, once }`. One of `payment` and `record` is `null`                                                                           | nothing                                                                |
| `payments.subscriptions` | `{ accountId }`. Without it, the visitor's own                                                                                                                          | `Subscription[]`                                                       |
| `payments.cancel`        | `{ id }`                                                                                                                                                                | `Subscription`                                                         |

`cameFrom` is the path of the page that the visitor was on. Somebody who doesn't pay goes back there.

### Shop

| Call                  | Input                                                  | Output                  |
| --------------------- | ------------------------------------------------------ | ----------------------- |
| `shop.products.get`   | `{ by: { id } }` or `{ by: { slug } }`, and `language` | product or `null`       |
| `shop.products.list`  | `{ category, search, limit, cursor, language }`        | `{ items, nextCursor }` |
| `shop.categories`     | `{ language }`                                         | `Category[]`            |
| `shop.cart.get`       | `{ language }`                                         | `Cart`                  |
| `shop.cart.add`       | `{ language, variantId, quantity, note }`              | `Cart`                  |
| `shop.cart.set`       | `{ language, lineId, quantity }`                       | `Cart`                  |
| `shop.cart.applyCode` | `{ language, code }`                                   | `Cart`                  |
| `shop.checkout`       | `{ language, returnTo, cameFrom }`                     | `{ url }`               |
| `shop.orders.get`     | `{ id }`                                               | `Order` or `null`       |
| `shop.orders.mine`    | `{}`                                                   | `Order[]`, newest first |

A product is `ProductBase`, the shop's own fields, and `url` and `seo` if the shop has a `path`.

`category` is the slug of one. `cameFrom` is the path of the page that the visitor was on, and the page for the address leads back there.

Products and categories are the collections `shop/products` and `shop/categories` in the definition, which `defineSite` adds for a shop.

### Search, email and the rest

| Call               | Input                                                                                                                                               | Output                                                                                              |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `search.find`      | `{ words, in: collection[], limit, language }`                                                                                                      | `{ collection, entry, passage: { text, field, at } }[]`, best first                                 |
| `search.like`      | `{ entry: OneRecord, in, limit, language }`                                                                                                         | the same                                                                                            |
| `email.send`       | `{ to, subject, text, replyTo, once }`                                                                                                              | nothing. In a handler, `run` in the message says which emails are repeats                           |
| `limits.take`      | `{ name, times, per: "minute" \| "hour" \| "day" }`                                                                                                 | nothing, or the refusal `too_many`                                                                  |
| `events.emit`      | `{ event, values }`. `event` is what the site listens to, such as `seats.sold`. Its first part is the extension's key in `defineSite`, not its `id` | nothing. It starts the handler `event:seats.sold`                                                   |
| `workflows.failed` | `{ workflow, id, from, error }`. `from` is the step to go on with, `{ name, count }` or `null`                                                      | nothing. Staff see it, and can start the run again                                                  |
| `forms.questions`  | `{ forms: name[] }`                                                                                                                                 | `{ [form]: { id, field }[] }`. `field` is a field definition: text, number, date, boolean or select |

The site asks for `data.preview` when a browser has the cookie `pakshi-preview`. If the answer isn't `null`, reads return the draft, every other call is refused, and the site's Worker adds a bar and stops caches.

The site asks for `data.find_moved` with `{ path }` when no page of its own answers. It gets the path of the page that an address of an old website leads to, or `null`.

The site asks for `forms.questions` before it renders a page, if a form in the definition has `staffQuestions`.

## Addresses that browsers use

| Request                                                                                            | Answer                                                                                                                                                                              |
| -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /pakshi/forms/<form>`                                                                         | `{ questions: { id, field }[] }`                                                                                                                                                    |
| `GET /pakshi/preview/<link>`                                                                       | Starts a preview in the first browser that opens it: a cookie, and on to the page of the entry                                                                                      |
| `GET /pakshi/preview/end`                                                                          | Ends it, and back to the page                                                                                                                                                       |
| `POST /pakshi/forms/<form>`, multipart. An answer to a question from staff is named `answers.<id>` | With `Accept: application/json`: `{ sent: true }` or `{ message, errors: { [input]: text } }`. Without it: back to the page with `?sent=<form>`, or a page that lists what is wrong |
| `GET <picture's address>?width=` 320, 640, 1280, 1920 or 2560                                      | The picture in that width                                                                                                                                                           |
| `GET /pakshi/sign-in?returnTo=<path>`, or the site's own page                                      | The sign-in page                                                                                                                                                                    |
| `GET /pakshi/pay/<secret>`, or the site's own page with `?pay=<secret>`                            | The payment page. `/back` behind it is where a provider sends the buyer                                                                                                             |
| `GET /pakshi/checkout/<secret>`, or the site's own page with `?checkout=<secret>`                  | The page for the address and the delivery of an order                                                                                                                               |
| `GET /pakshi/subscriptions/<secret>`                                                               | `manageUrl`: stop a subscription, keep it after all, or change the card                                                                                                             |
| `POST /pakshi/webhooks/<provider>`                                                                 | For the notices of `stripe`, `razorpay` or `mips`                                                                                                                                   |

`<Form>` adds three inputs, whose names are `formInputs` in `packages/definition`. `pakshi.website` is hidden and must stay empty. `pakshi.opened` is when the server made the page, and `pakshi.waited` is how long it was open, from a browser with JavaScript. One of the two must say that at least 2 seconds went by. A form that is written without `<Form>` has to send them too.

A visitor's times, as in an `<input type="datetime-local">`, are times where the business is.

## Handlers in the site

`handler` in the message is from `handlerName`. A thrown error comes back as `{ failed }`.

| Handler                      | Input                                                                                                                                              | Answer                                                                                                   |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `event:<event>`              | The event as `EventsOf` in `src/handlers/events.ts` has it, with `eventId`. Collections without records may be left out of `created` and `removed` | `null`                                                                                                   |
| `job:<name>`                 | `{}`                                                                                                                                               | `null`                                                                                                   |
| `action:<collection>.<name>` | `{ record, input, staff: { id, name, email }, language }`                                                                                          | `{ message: text or null }`, or `{ refused }` with the whole refusal that stopped it. Show both to staff |
| `report:<name>`              | `{}`                                                                                                                                               | The rows, as the report's `columns` say                                                                  |
| `workflow:<name>`            | `{ id, from }` from `workflows.failed`, when staff try it again                                                                                    | `null`. Cloudflare goes on with the run                                                                  |
| `provider:email.send`        | `OutgoingEmail` from `@pakshi/module`                                                                                                              | `null` or `{ refused }`                                                                                  |

Cloudflare runs the workflows themselves, without the Runtime: see `runWorkflow` in `src/worker.ts`.

An extension's own handlers have its `id` and `|` in front. The `<collection>` in an extension's action is the short name, such as `pakshi-seats|action:tickets.move`.

## Formatted text

`$text.document` is TipTap's JSON with these nodes: `paragraph`, `heading` (level 2 or 3), `bulletList`, `orderedList`, `listItem`, `blockquote`, `horizontalRule`, `hardBreak`, and `text` with the marks `bold`, `italic` and `link`. Pakshi adds two:

- `{ "type": "image", "attrs": { "image": { "$image": ... } } }`
- `{ "type": "block", "attrs": { "id": "...", "block": "quote", "values": { ... } } }` for one of the field's own `blocks`, with its values in wire form
