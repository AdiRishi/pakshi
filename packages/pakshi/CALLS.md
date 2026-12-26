# What the site and the Runtime ask each other

This is for the people who build the Runtime's modules. `CallMessage`, `HandleMessage` and the wire form of values are in `packages/definition/src/wire/wire.ts`.

These rules hold for every call:

- Dates, money, pictures, files, private links and formatted text have their wire form, such as `{ "$date": "..." }`.
- Every property of an input is always there. What the site's code left out is `null`.
- A collection has the name it has in the definition. For an extension that is `pakshi-seats/tickets`, in inputs and in answers. The SDK removes the first part before the extension's code sees it.
- A call that needs an account refuses with the code `signed_out` when nobody is signed in. The SDK then sends the visitor to the sign-in page and back. Writes of `site.data` and `payments.start` rely on it. A read of `site.data` doesn't refuse: whoever isn't signed in has no records.
- `payments.start` refuses with `cannot_pay` when the owner hasn't given the keys of the payment provider yet. It saves nothing then.
- `visitor` is `null` in a handler. With the actor "visitor", the SDK stops such a call with advice, and the Runtime refuses it. With the actor "business" it can be there: the answer goes to that browser in the end, which matters for a preview and the address of a private file.

## Calls from the site

Each module describes its calls in `src/contract`, and `Ask` in `src/calling/calls.ts` takes their names, inputs and answers from there. What the types there don't say:

- `data.get` for a `single()` has the collection's name as `id`. Answer the defaults before staff first publish it, and in a language in which they haven't, what all languages share with the defaults of the rest. Answer `null` only if a required field has no default, and the SDK names that field.
- `data.write` with an `upsert` has a new `id` for the case that there is no record yet.
- For the actor "visitor", `data` has published content, the visitor's own records, and in a collection with `moderated` what staff approved. `include` and a filter through a reference stop there too. Any other records are refused, except for `data.get` by a private link, and `data.left`. For the actor "business", `data` has everything.
- For the actor "visitor", `payments` and `shop` have what the visitor paid or ordered. About a record of their own, `payments.list` also says that somebody else paid, with `buyer: null`. `payments.refund` answers `not_found` for anything that isn't theirs.
- `include: ["account"]` names the owner of a record: with the ID and the name for a visitor, and whole for the business.
- `actor` says for whom the site asks: the visitor with `site`, the business with `site.system`. An operation that isn't for visitors is then refused. `data`, whose calls have no `contract()` yet, looks at it for each collection.
- With `withPrivate`, each entry of `data.get` and `data.list` says in `opened` whether its private fields are there. A visitor opens their own records, and content that they have access to.
- `access.has` answers `false` for a visitor who isn't signed in.
- `events.emit` starts the handlers `event:<event>:<name>`. For an event of an extension, the first part of its name is the extension's key in `defineSite`, not its `id`. An event of the site has the name that is in its definition.
- In a handler, `run` in the message says which emails are repeats.
- `pressedBy` is what the member of staff may do who pressed the button. The Runtime sends it to the handler, and the SDK sends it back with each call, also from a workflow that the button starts. A call that asks staff for a code each time, such as `payments.refund`, is refused unless they may do it and Studio has checked their code before the button ran, which it does for a button with `needs: "payments.refund"`. The others have the rights of the business. So is another value in a field of an account with `changeNeeds`.
- Products and categories are the collections `shop/products` and `shop/categories` in the definition, which `defineSite` adds for a shop.

The site asks for `data.preview` when a browser has the cookie `pakshi-preview`. If the answer isn't `null`, reads return the draft, every other call is refused, and the site's Worker adds a bar and stops caches.

The site asks for `data.find_moved` when no page of its own answers.

The site asks for `forms.thanks` before it renders a page with `?sent=<form>`. It is what staff say there in Studio, or `null` for the words of the site.

The site asks for `forms.questions` before it renders a page, if a form in the definition has `staffQuestions`.

The site asks for `forms.check_sender` before it runs an action for an `<ActionForm>`, if nobody is signed in and something is typed in the form. It refuses with `invalid` what a program has filled in, and with `too_many` what comes too often from one network.

## Addresses that browsers use

| Request                                                                                            | Answer                                                                                                                                                                                      |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /pakshi/forms/<form>`                                                                         | `{ questions: { id, field }[] }`                                                                                                                                                            |
| `GET /pakshi/preview/<link>`                                                                       | Starts a preview in the first browser that opens it: a cookie, and on to the page of the entry                                                                                              |
| `GET /pakshi/preview/end`                                                                          | Ends it, and back to the page                                                                                                                                                               |
| `POST /pakshi/forms/<form>`, multipart. An answer to a question from staff is named `answers.<id>` | With `Accept: application/json`: `{ sent: true, thanks }` or `{ message, errors: { [input]: text } }`. Without it: back to the page with `?sent=<form>`, or a page that lists what is wrong |
| `GET <picture's address>?width=` 320, 640, 828, 1280, 1920 or 2560                                 | The picture in that width                                                                                                                                                                   |
| `GET /pakshi/sign-in?returnTo=<path>`, or the site's own page                                      | The sign-in page                                                                                                                                                                            |
| `GET /pakshi/pay/<secret>`, or the site's own page with `?pay=<secret>`                            | The payment page. `/back` behind it is where a provider sends the buyer                                                                                                                     |
| `GET /pakshi/checkout/<secret>`, or the site's own page with `?checkout=<secret>`                  | The page for the address and the delivery of an order                                                                                                                                       |
| `GET /pakshi/subscriptions/<secret>`                                                               | `manageUrl`: stop a subscription, keep it after all, or change the card                                                                                                                     |
| `POST /pakshi/webhooks/<provider>`                                                                 | For the notices of `stripe`, `razorpay`, `mips` or a provider by another author                                                                                                             |

`<Form>` adds three inputs, whose names are `formInputs` in `packages/definition`. `pakshi.website` is hidden and must stay empty. `pakshi.opened` is when the server made the page, and `pakshi.waited` is how long it was open, from a browser with JavaScript. One of the two must say that at least 2 seconds went by. A form that is written without `<Form>` has to send them too.

A visitor's times, as in an `<input type="datetime-local">`, are times where the business is.

## Handlers in the site

`handler` in the message is from `handlerName`. A thrown error comes back as `{ failed }`.

| Handler                      | Input                                                                                                                                              | Answer                                                                                                   |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `event:<event>`              | The event as `EventsOf` in `src/handlers/events.ts` has it, with `eventId`. Collections without records may be left out of `created` and `removed` | `null`                                                                                                   |
| `job:<name>`                 | `{}`                                                                                                                                               | `null`                                                                                                   |
| `action:<collection>.<name>` | `{ record, input, staff: { id, name, email, permissions }, language }`                                                                             | `{ message: text or null }`, or `{ refused }` with the whole refusal that stopped it. Show both to staff |
| `report:<name>`              | `{}`                                                                                                                                               | The rows, as the report's `columns` say                                                                  |
| `workflow:<name>`            | `{ id, from }` from `workflows.failed`, when staff try it again                                                                                    | `null`. Cloudflare goes on with the run                                                                  |
| `provider:email.send`        | `OutgoingEmail` from `@pakshi/module`                                                                                                              | `null` or `{ refused }`                                                                                  |
| `provider:payments.<id>`     | `{ question, secrets }`: a `ProviderQuestion` from `packages/definition`, and the values of the provider's keys                                    | What the author's function returned, as in `packages/module/src/payment-provider.ts`                     |

Cloudflare runs the workflows themselves, without the Runtime: see `runWorkflow` in `src/worker.ts`.

An extension's own handlers have its `id` and a slash before the name, as in `event:pakshi-seats/payment.paid`. The `<collection>` in an extension's action is the short name, such as `action:pakshi-seats/tickets.move`.

## Formatted text

`$text.document` is TipTap's JSON with these nodes: `paragraph`, `heading` (level 2 or 3), `bulletList`, `orderedList`, `listItem`, `blockquote`, `horizontalRule`, `hardBreak`, and `text` with the marks `bold`, `italic` and `link`. Pakshi adds two:

- `{ "type": "image", "attrs": { "image": { "$image": ... } } }`
- `{ "type": "block", "attrs": { "id": "...", "block": "quote", "values": { ... } } }` for one of the field's own `blocks`, with its values in wire form
