---
title: "Reference"
description: "Every name in the SDK, made from the comments in its types."
---

## `defineSite(definition)`

[Read the guide](./start.md)

### The definition

- `name: string`
- `timeZone: string`: Such as "Asia/Kolkata". Jobs, dates and `site.today()` follow it.
- `languages: [string, ...string[]]`: Such as ["en-GB"] or ["en-MU", "fr", "mfe"]. The first is the main one, and sets how money looks.
- `data: Collections`: What the site stores. Make each one with content(), single(), records() or form().
- `accounts?`: Visitors can sign in. Adds `site.accounts` and `site.access`.
  - `join`: "anyone" can make an account, or only people whom staff "invited". With
    `{ domains: ["school.example"] }`, it's everybody with an email address there, and whom staff invite.
    Take a domain out, and its people are signed out.
    - `domains: [string, ...string[]]`
  - `signInWith?: ("email" | "google")[]`: The default is ["email"], a code by email.
  - `fields?: Fields`: What else you keep about each account. The sign-in page asks for the required ones, unless they say `visitor: "read"` or `"hidden"`. Only your code and staff set those. Give one that opens doors, such as a role, `changeNeeds: "staff.edit"`, so that only owners set it in Studio.
- `payments?`: The site takes money. Adds `site.payments`.
  - `currencies`: Who collects each currency, as in `{ INR: "razorpay", GBP: "stripe" }`. Another company needs a provider from `definePaymentProvider` in `@pakshi/module` or a package that uses it.
  - `tax?`: Prices include it, and every payment gets an invoice. Staff write the legal name and the tax number in Studio, so neither stands here.
    - `name: string`
    - `percent: number`
- `shop?`: A catalogue with stock, a cart, discounts, delivery and orders. Adds `site.shop`. Needs `payments`.
  - `deliverTo: string[]`: Countries, such as ["GB", "IE"]. Staff set the prices of delivery in Studio.
  - `` path?: `/${string}` ``: The page that shows one product, as in "/products/$slug". It gives products `url` and `seo`, a place in the sitemap, and old addresses that lead to new ones.
  - `fields?: Fields`: Details of your own on every product, such as the care instructions.
- `search?: { [collection: string]: string[] }`: Visitors can search by meaning, in their own words. Name the collections and the fields to look in,
  as in `{ talks: ["title", "transcript"], essays: ["title", "body"] }`. Adds `site.search`. A private
  field can be in it: the entry is then found, and its words stay hidden.
- `menus?: { [name: string]: Menu }`: Menus that staff arrange in Studio, as in `{ main: { label: "Main menu" } }`. Adds `site.menus`.
- `studio?`: How Studio looks to the staff of this business.
  - `names?`: What you call its pages, as in `{ people: "Students", payments: "Fees" }`. A collection has a `label` of its own.
  - `menu?`: Its menu, in your order, as in
    `["people", { collection: "lessons" }, { group: "Website", items: [{ collection: "news" }, "media"] }]`.
    Home stands first, and Settings last. What isn't in it is still found with Find.
    - `collection: string`
    - `report: string`
    - `group: string`
    - `items`
      - `collection: string`
      - `report: string`
- `pages?`: Pakshi serves pages for signing in (/pakshi/sign-in), the visitor's payments and details
  (/pakshi/account), paying, and the address and delivery of an order. To use a page of your own,
  give its path here and show the component on it: `<SignIn />`, `<Account />`, `<Payment />` or
  `<Checkout />`. With or without pages of your own, `look` gives them the colours and the font of
  your site.
  - `look?`: Without it, these pages are white with black buttons, in the font of the visitor's device.
    - `` accent?: `#${string}` ``: Buttons and links, as in "#b3261e".
    - `` background?: `#${string}` ``: Behind everything. Without it, white, or almost black for visitors who prefer dark pages. With it and without `dark`, the pages look the same for everybody.
    - `` text?: `#${string}` ``
    - `font?: string`: A font file in `public/`, as in "/fonts/inter.woff2", or names as in CSS, such as "Georgia, serif".
    - `headingFont?: string`: Another one for headings.
    - `dark?`: For visitors who prefer dark pages, if your stylesheet has dark colours too. `accent` and `text`
      are those from above unless you give others. Your stylesheet also needs
      `:root { color-scheme: light dark }`, or browsers put a colour of their own behind `<Account />`.
      - `` background: `#${string}` ``
      - `` accent?: `#${string}` ``
      - `` text?: `#${string}` ``
  - `` signIn?: `/${string}` ``
  - `` afterSignIn?: `/${string}` ``: Where people start who sign in without coming from a page of the site, as in "/desk": from the
    link in an invitation, for example. Everybody else goes back to the page that they were on.
    Without it, it's "/".
  - `` account?: `/${string}` ``
  - `` payment?: `/${string}` ``
  - `` checkout?: `/${string}` ``
- `email?`: The site sends emails. Adds `site.system.email`. `accounts` and `payments` need it, for sign-in codes and receipts.
  - `from: string`: The address that they come from, as in "hello@millstreet.example" or "Mill Street <hello@millstreet.example>".
  - `provider?`: Another service than Cloudflare, from `defineEmailProvider` in `@pakshi/module` or a package that uses it.
    - `secrets: string[]`: Names of the keys that it needs. `pakshi secret set` stores their values.
    - `send`
- `permissions?: { [name: string]: string }`: What staff may do beyond Pakshi's own permissions, each with the sentence that an owner reads when
  they compose a role, as in `{ "results.read": "See the results of clients" }`.
- `roles?: { [name: string]: { label: string; can: string[] } }`: Roles of your own to start with, beside those of Pakshi, as in
  `{ teacher: { label: "Teacher", can: ["lessons.edit"] } }`. An owner changes them in Studio.
- `events?: { [name: string]: Fields }`: Events of your own, with what each one carries, as in
  `{ "workshop.confirmed": { requestId: field.text() } }`. `site.emit` sends one, and `site.on` hears it.
- `secrets?: string[]`: Names of keys for other services, such as ["SMS_KEY"]. `pakshi secret set SMS_KEY` stores the value.
- `modules?: AddedModules`: Modules by other authors, which work beside the data in the Runtime. The site asks them at
  `site.modules.<name>`.
- `extensions?`: Features by other authors, which are a part of the site's own code.

## Collections

[Read the guide](./what-to-use.md)

### `content(options)`

STAFF write these in Studio: articles, team members, events. Every entry has drafts, history and
a publish date. Your code reads what is published, and nothing else.

- `label?: string`
- `path?`: The page that shows one entry, as in "/events/$slug". It gives you previews, `url`, `seo` and the
  sitemap. When staff change the address of a published entry, the old one leads to the new one.
- `fields`
- `showIf?`: Fields that staff see only when others have these values, as in `{ venue: { kind: "In person" } }`. They must be optional, and read as `null` when hidden.
- `capacity?`: The most that staff can plan, such as one film at a time in a hall. Studio refuses to publish what
  doesn't fit, and names what is in the way. The rules are those of `records()`.
- `indexes?`

### `single(options)`

One entry that always exists, which STAFF write in Studio: the homepage, opening hours.

- `label?: string`
- `path?`: The page that shows it. It gives you previews, `url`, `seo` and the sitemap.
- `fields`
- `showIf?`: Fields that staff see only when others have these values, as in `{ venue: { kind: "In person" } }`. They must be optional, and read as `null` when hidden.

### `records(options)`

YOUR CODE writes these: bookings, replies, votes. Staff can see them in Studio, and change them unless you say no.

- `label?: string`
- `fields`
- `owned?`: Each record belongs to an account. It gets `accountId`, and `site.data.<name>` reads and
  writes only the records of the visitor. `whenAccountDeleted` says what happens to them when the
  account goes.
- `whenAccountDeleted?`: What happens to these records when their account is deleted.

  - "delete" removes them, whatever points at them: a wish list.
  - "keep" leaves them without an owner, and `accountId` reads as `null`: orders and invoices,
    which the business has to keep.
  - "refuse" keeps the account while it has such a record: a tool that is still on loan. Whoever
    tries reads that there is something left in this collection, by its `label`.
  - "refuseIfUsed" removes them, and keeps the account only while a reference with
    `whenDeleted: "refuse"` points at such a record, or at what `whenDeleted: "delete"` deletes
    with it.

- `readers?`: People beside the owner who read a record: the names of `field.account()` fields, as in
  `readers: ["cookId"]`. In a page, `site.data` then has the record for each of them too, with its
  private fields and files, but `null` for a `field.privateLink`. Only the owner writes it.
- `unique?`: What no two records may share, as in `["email", ["roomId", "day"]]`. `get` and `upsert` can find a record by it.
- `capacity?`: The most that fits, such as the places in a class. It holds when many people save at once. Every
  record takes its place until it is deleted, unless `where` leaves it out.

  - `{ max: { classId: "places" } }`: for each class, the number that staff put in its `places`.
  - `{ max: 3, per: ["day"] }`: three on each day.
    With `owned: true`, `accountId` can be in it: `per: ["accountId", "month"]`.
    A record whose reference in `per` is empty takes no place in that rule: a lesson online needs no room.
  - `{ max: { dormId: "beds" }, during: ["arrives", "leaves"], counts: "people" }`: at no moment
    more than the beds. The last day is free for the next guest. `during` takes two dates or two
    times. A record takes as many beds as its `people`. Without `counts`, it takes one.

  Several rules go in a list, and all of them hold: `[{ max: 1, per: ["teacherId"], during }, { max: 2, during }]`
  is a teacher who can't be in two places, and a hall that fits two lessons. Give them a `name`, as in
  `{ name: "bus", max: 48 }`, and a refusal has it as `rule`, and `left("bus")` asks about one.

  `where` says which ones take a place, as in `{ max: 12, where: { status: "booked" } }`. The others
  take none, so a cancelled booking frees its place. A collection that has a field with options
  must say it, and `where: "all"` means every record.

  A record always takes something: a period that ends when it starts, or a count below 1, is
  refused as "invalid". A day's hire is `from: "2027-06-05", until: "2027-06-06"`.

- `indexes?`: Fields that you filter or sort by, and lists of fields that you use together. Without one, a large collection gets slow.
- `retain?: Retain`: How long a record is kept after it was made, as in "1 year" or "90 days". Pakshi then deletes
  it for good, with its files, in the night. Use it for what you promised to forget.
- `staff?`: What staff may do in Studio. The default is "edit".
- `todo?`: The records that staff still have to do something with, as in `{ status: "Needs a yes" }` or
  `{ packed: false }`. Studio counts them on its first page and in the menu, and its list has the
  options of that field as tabs. Change the field when it's done, and the record leaves the count.
- `views?`: How staff can look at these records in Studio, besides a table. The first one opens.

  - `{ board: "status" }`: a column for each option of a `field.select()`. Staff carry a record from
    one to the next, which changes the field.
  - `{ calendar: "day" }` or `{ calendar: ["startsAt", "endsAt"] }`: by a date or a time.

  A table is always there. It is the last one, unless you name it: `["table", { board: "status" }]`.
  - `board`
  - `calendar`

### `form(options)`

VISITORS write these from a page, with `<Form to="enquiries">`: contact, sign-up, feedback. Pakshi stops spam.

- `label?: string`
- `fields`: The questions that your code or page needs. Staff can't change these.
- `staffQuestions?`: Staff can add questions of their own in Studio. `<Form>` shows them, and each record has `answers`.
- `notify?`: Who gets an email about each one. It needs `email` in the definition.
- `retain?: Retain`: How long a record is kept after it was made, as in "1 year" or "90 days". Pakshi then deletes
  it for good, with its files, in the night. Use it for what you promised to forget.

## Fields

[Read the guide](./content.md)

### `field`

- `text(options?)`
  - `default?`: What it says until somebody changes it. For a field that is `translated`, write one for each language: `{ en: "Welcome", fr: "Bienvenue" }`.
  - `multiline?: boolean`
  - `format?: "email" | "url" | "phone"`
  - `maxLength?: number`
  - `translated?`: Each language has its own text.
- `slug(options)`: The readable part of an address, such as `raag-yaman`. No two entries can share one.

  For pages below other pages, name the reference to the page above in `under`, such as
  `parentId`. The slug of the team below "about" is then `about/team`.
  - `label?: string`: What staff read in Studio. Made from the name if you leave it out.
  - `renamedFrom?: string`: The name that this field had when the site first went online with it. Its values stay with it,
    without a copy. Keep this line as long as the field is there.
  - `from: string`
  - `under?: string`
  - `translated?`

- `richText(options?)`
  - `translated?`
  - `default?`: What it says until somebody changes it: `markdown("Ask at **the desk**.")`. For a field that is `translated`, write one for each language.
  - `blocks?`: Parts that staff can put between two paragraphs, such as `{ video: { url: field.text() } }`.
    With a label for staff it is `{ video: { label: "Film", fields: { url: field.text() } } }`.
    `<RichText>` asks how to show each.
- `number(options?)`: A whole number, unless you set `decimals`. `min` and `max` hold when people save at once, too.
  - `default?`
  - `min?: number`
  - `max?: number`
  - `decimals?: Parts`
- `money(options)`: An amount that staff or your code set. Name its currency, or several if a record can be in any
  one of them, as the total of an order in rupees or in pounds:
  `field.money({ currency: ["INR", "GBP"] })`. Only an amount in one currency can be filtered and
  sorted by. A default is `money(25, "GBP")`. For a price that staff type once for each currency,
  use `field.price`.
  - `currency`
  - `default?`
- `price(options)`: What something costs, with one amount for each currency that the site sells in. Staff fill in
  each one, and your code writes it as `{ INR: money(4999, "INR"), GBP: money(49, "GBP") }`. A
  read gives one amount: in the `currency` that it asks for, or in the first one that the site
  collects.
  - `currencies`
- `boolean(options?)`
  - `default?: boolean`
- `date(options?)`: A day without a time, such as "2027-02-14".
  - `default?`
- `datetime(options?)`
- `time(options?)`: A time of day, such as "18:30", for a weekly class or opening hours. `site.at(day, time)` gives the moment on one day.
  - `default?`
- `select(options)`: One of the options, or several with `many: true`. Staff see the options as you write them.
  - `options`
  - `many?`
  - `max?`: The most that somebody can choose, with `many: true`.
  - `default?`
- `image(options?)`
- `file(options?)`
  - `types?: string[]`
  - `maxMb?: number`
- `link(options?)`: Where something leads, such as a button. Staff choose a page of the site or type another address.
  Your code reads the whole address, and gives one: that of another website, or the `url` of an
  entry. A page that gets another address keeps its links. A link is `null` while its page isn't
  online, also in a field that staff must fill in.
- `transcript(options?)`: What is said in a video or a recording, with times. Staff upload a subtitle file (.srt or .vtt) here.
  If `from` names the `file` field beside it with the recording, they can also press a button, and
  Pakshi listens and writes it. They read and correct it before they publish. Only `get` brings a
  transcript, because it is long. Lists leave it out.
  - `from?: From`
  - `translated?`: Each language has its own subtitles.
- `reference(options)`: Points at an entry of another collection. Name it like `courseId`, and `include` adds `course`.
  - `to: To`
  - `many?`
  - `max?`: The most that somebody can choose, with `many: true`.
  - `whenDeleted?`: What happens here when staff or your code delete the other one. The default is "refuse".
- `account(options?)`: A person with an account, in a field called like `cookId`. `include: { cook: true }` adds their
  `id` and `name`, or `null` once the account is gone. A write that names an account which isn't
  there is refused.
- `privateLink(options)`: An unguessable address that Pakshi makes for each record. Whoever has it may open the page, so reads leave it out until you pass `withPrivate: true`. Studio shows it with a copy button.
  - `label?: string`: What staff read in Studio. Made from the name if you leave it out.
  - `renamedFrom?: string`: The name that this field had when the site first went online with it. Its values stay with it,
    without a copy. Keep this line as long as the field is there.
  - `` path: `/${string}` ``
- `list(options)`: Items of one shape that staff add and drag. Each has an `id` that stays the same. A reference in
  it is slow to follow back: before Pakshi deletes what it points at, it reads every list. Put one
  that many records have beside the list.
  - `fields`: A text in an item can be `translated`. The languages then share the items and their order, and
    each has its own words.
  - `min?: number`
  - `max?: number`
  - `translated?`: Each language has a list of its own, with other items.
- `group(options)`: Fields that belong together and have one value each, such as the opening hours of a day. Your
  code reads `hours.opens`. For several of the same, use `field.list`.
  - `fields`
- `address(options?)`: Where somebody lives or a parcel goes. Studio asks for what the country needs, in its order and
  by its names, and a wrong postcode is refused. Your code writes at least `line1`, `city` and
  `country`, and reads `lines` too, ready for a page or a label.
- `json: JsonFunction`: What only your code reads and writes, such as the answer of another service. Say what it is, as
  in `field.json<{ score: number }>()`. Staff see it as text, or not at all with
  `staff: "hidden"`. Nothing filters or sorts by it.
- `blocks(options)`: Items of different shapes that staff add and drag. `type` says which one an item is. Each has its fields, or a label for staff as well: `{ film: { label: "Film", fields: { url: field.text() } } }`.
  - `types`: A text in one can be `translated`, as in a `field.list`.
  - `translated?`: Each language has sections of its own, in an order of its own.

### Options that almost every field takes

- `label?: string`: What staff read in Studio. Made from the name if you leave it out.
- `renamedFrom?: string`: The name that this field had when the site first went online with it. Its values stay with it,
  without a copy. Keep this line as long as the field is there.
- `help?: string`
- `optional?`: Every field is required unless you say `optional: true`. An empty one reads as `null`.
- `staff?`: In a collection: what staff may do with this field in Studio. The default is "edit". With "read"
  they see it and only your code changes it. With "hidden" Studio never gets it. Where staff can
  add a record, a field that they can't fill in needs a default or `optional: true`.
- `visitor?`: In `accounts`: what the person may do with this field themselves. The default is "edit": they
  fill it in when they join, and change it on their account page. With "read" they see it there,
  and only staff and your code set it, such as the partner that they belong to. With "hidden" they
  are never shown it. A required one that they can't fill in needs a default.
- `changeNeeds?: Permission`: For a field of an account that gives somebody power on your pages, such as a role: only staff with
  this may change it. Only an owner has "staff.edit". It holds for your buttons too, and the person can't
  change it either, as with `visitor: "read"`.
- `private?`: For what visitors may not see until your code says so, such as a paid video. Reads leave the
  field out until you pass `withPrivate: true`.

## The site

[Read the guide](./pages.md)

### `site`, for the visitor

- `accounts`
- `access`
- `system`: Acts for the business, and not for the visitor. It is the only one that works in `src/handlers`,
  where there is no visitor. In a page, return only what this visitor may see.
- `shop`
- `secrets`
- `extensions`
- `timeZone: string`: The one of the business, from your definition, for `new Intl.DateTimeFormat("en-GB", { timeZone: site.timeZone })`.
- `language`: The language of the page: the one in its address, as in `/hi/courses`, or else the visitor's, or else
  the first in `languages`. Reads, menus and the cart follow it by themselves. This is for words of
  your own, as in `words[site.language]`. In a handler it is the first in `languages`.
- `now()`: The time now. Tests can move it, unlike `new Date()`.
- `today(shift?)`: Today's date where the business is, as "2027-02-14". `site.today({ days: 14 })` is two weeks from now.
  - `days: number`
- `at(day, time)`: That time where the business is, as in `site.at("2027-06-01", "09:00")`. A time that the clocks skip is refused as "invalid". One that comes twice is the first. The server's clock is UTC, so `new Date("2027-06-01T09:00")` is another hour.
- `url(path)`: The full address of a page, for emails and feeds.
- `rateLimit(name, options)`: Throws "too_many" when this visitor has done it too often. `for` counts for somebody else, such as
  the ID of whoever a key of your own API belongs to.
  - `times: number`
  - `per: "minute" | "hour" | "day"`
  - `for?: string`
- `on(event, handler)`: Runs after something happened. Call it at the top of a file in `src/handlers`. Several can hear
  one event, each under a `name` of its own, which staff read when it fails. One that throws runs
  again alone, so make it safe to repeat. `eventId` belongs to this handler and this event and stays
  the same: pass it as `once`, or to other services that must not do something twice.
  - `name: string`: What it does, such as "Send the ticket".
  - `run`
- `emit`: Sends an event of your own, from `events` in the definition. It is saved before this returns, and
  its handlers run after the answer. So a page gives work to the background with it. Of all with the
  same `once`, only the first is sent. To send it with what you write, or not at all, use the `emit`
  that `batch` gives you.
- `job(name, options)`: Runs on a schedule. `cron` follows the site's time zone: "0 6 * * *" is six in the morning.
  - `cron: string`
  - `run`
- `action(collection, name, options)`: Adds a button to each record in Studio. Staff see the text that `run` returns. If a refusal stops it, they see why, as in "This class is full".
  - `label: string`
  - `when?`: Shows the button only on records that match. Pakshi checks it again before it runs.
  - `confirm?: string`: What staff must agree to first.
  - `needs`: What staff need to press it, such as "bookings.edit". Your code then has the rights of the
    business, so this is what keeps a person out. Studio hides the button from everybody else.
    Several names in a list must all be theirs, and "any staff" is for whoever sees the record.
    A button that gives money back needs "payments.refund", which asks for a code from their
    phone. Without it, `site.payments.refund` refuses in the middle of the button's code.
  - `input?`: What staff fill in first.
  - `run`
- `report(name, options)`: Adds a page to Studio with up to 1,000 rows, which your code works out each time staff open it.
  `needs` says who sees it, such as "payments.read" for sums, or "any staff". An amount in it stays
  hidden from whoever lacks "payments.read".
  - `label: string`
  - `help?: string`
  - `needs`
  - `columns`
  - `rows`
- `tile(name, options)`: Adds a number to the first page of Studio, which your code works out each time staff open it:
  `run: async () => ({ value: await site.system.data.alerts.count({ where: { status: "Open" } }) })`.
  `to` says which list or report it leads to. `needs` says who sees it. An amount stays hidden from
  whoever lacks "payments.read".
  - `label: string`
  - `needs`
  - `run`
- `webhook(name, options)`: Hears another service at `/pakshi/hooks/<name>`. Pakshi checks who sent a message, answers the
  sender at once, and calls `run` as it calls any handler: again if it fails, and a single time for
  a message that comes twice. Read `node_modules/pakshi/docs/events-and-jobs.md` for the senders.
  - `signedWith`
    - `secret`: One of `secrets`. While you change it, write the old and the new one with a space between them.
    - `as: As`: How the sender signs. "standard" is for whoever follows Standard Webhooks, such as Resend,
      Clerk and OpenAI. For others, say the header with the HMAC of the body.
  - `input?`: Fields of the JSON that `run` needs. They are checked and typed, and `body` has everything.
  - `run`
  - `once?: MessageName`: Where the sender's name for a message is, if it isn't at the usual place.
- `workflow(name, options)`: Code that can wait for days and continues after a restart. Export it to start it from other files.
  - `input`
  - `run`

### `site.system`, for the business

`site.system`: the business itself.

- `accounts`
- `access`
- `shop`
- `email`

### What both have

What `site` and `site.system` both have, with the same names.

- `data`: Each collection from `data`. In a page, what staff published and the visitor's own records.
- `batch(changes)`: Saves several changes together, or none of them. Read what you need before it, and use `if` to
  stop when something changed since. Refusals: those of the writes in it.
- `payments`
- `search`
- `menus`
- `modules`: The modules by other authors, under the names in `modules`.

## `site.data.<name>`

[Read the guide](./records.md)

### Read any collection

- `get(key, options?)`: One, by its ID or by something unique, as in `get({ slug })`. `null` if there is none.
  - `language?`: Another language than the one of the page. In a handler, the default is the site's first.
  - `fallback?: boolean`: Also brings what isn't published in this language, in the first language of the site that it has,
    with what `include` adds. `language` of each entry says which one that is.
- `list(options)`: One page of them, at most `limit`.
  - `language?`: Another language than the one of the page. In a handler, the default is the site's first.
  - `fallback?: boolean`: Also brings what isn't published in this language, in the first language of the site that it has,
    with what `include` adds. `language` of each entry says which one that is.
- `list()`: @deprecated
- `all(options?)`: All of them: `await` it for a list of up to 1,000, or loop with `for await`.
  - `language?`: Another language than the one of the page. In a handler, the default is the site's first.
  - `fallback?: boolean`: Also brings what isn't published in this language, in the first language of the site that it has,
    with what `include` adds. `language` of each entry says which one that is.
- `count(options?)`: How many match. With `by` it is a row for each group, as in `count({ by: ["status"] })`, which gives
  `[{ status: "new", count: 4 }]`.
  - `language?`: Another language than the one of the page. In a handler, the default is the site's first.
  - `fallback?: boolean`: Also brings what isn't published in this language, in the first language of the site that it has,
    with what `include` adds. `language` of each entry says which one that is.
  - `by?`: One row for each value, as in `by: ["status"]`, or for each month, as in
    `by: [{ month: "createdAt" }]`. There is also `day`, `week` and `year`, in the time zone of the
    site. What has no entry has no row.
  - `withPrivate?`: Lets `by` and `sum` use the private fields. Whoever gets the answer learns something of them.
- `sum(field, options?)`: Adds up a number or an amount, as in `sum("total")`, or for each group, as in
  `sum("total", { by: [{ month: "createdAt" }] })`. A field in several currencies has one sum for
  each of them.
  - `language?`: Another language than the one of the page. In a handler, the default is the site's first.
  - `fallback?: boolean`: Also brings what isn't published in this language, in the first language of the site that it has,
    with what `include` adds. `language` of each entry says which one that is.
  - `by?`: One row for each value, as in `by: ["status"]`, or for each month, as in
    `by: [{ month: "createdAt" }]`. There is also `day`, `week` and `year`, in the time zone of the
    site. What has no entry has no row.
  - `withPrivate?`: Lets `by` and `sum` use the private fields. Whoever gets the answer learns something of them.

### Options of every read

- `include?`: Brings what a reference points at. It is `null` if that isn't published.
- `withPrivate?`: Adds the fields marked `private`, and `opened`. In a page they come only for what the visitor may
  open: their own records, and content that they have access to. So look at `opened` first.
- `select?`: Only these fields and `id`, as in `select: { title: true, day: true }`. The rest isn't read, and
  doesn't go to the browser.

### The currency of every read

For whatever reads entries.

- `currency?`: The currency of a `field.price`. The default is the first one that the site collects. A price
  without an amount in it comes in the first currency of its field that it has one in.

### Options of `list`, `all` and `count`

- `where?`: As in `{ status: "open", seats: { gte: 2 }, repliedAt: null }`. Every line must match.

### Options of `list` and `all`

- `orderBy?`

### Options of `list`

How much of a list. Every list in Pakshi takes these.

- `limit?: Many`: How many at most, up to 100. For all of them use `all()`.
- `cursor?: string | null`: For "Show more": the `nextCursor` of the page before. An unknown one starts from the top.
- `page?: number`: For page numbers, from 1. Use it with `total: true`.
- `total?`: Adds `total`, the number of all matches.

### What `list` returns

- `items`
- `nextCursor: string | null`: Pass it back as `cursor` for the next page. `null` on the last one.
- `total: number`: All matches, on every page.

### Read a `single()`

- `get(options?)`: Before staff first publish it, a field has its default, and `null` if it has none. So a page
  shows nothing for what is `null`, or says that it comes soon. Published in one language, it has
  the fields that aren't translated in every language.

### Change records and forms

Each of these returns the saved record. If nothing was saved, it throws a `Refusal`, so you can't miss it.

- `create(values, options?)`: Refusals: "invalid", "out_of_range", "duplicate", "full".
  - `accountId: string`
  - `id?: string`: Only for a record that something else knows by an ID already: one that you move here, or one that
    a caller may send twice. The second time is refused as "duplicate". Leave it out otherwise.
  - `withPrivate?`: Adds the fields marked `private` to the answer, such as the private link of a new record.
- `update(id, changes, options?)`: Fields that you leave out stay as they are. Refusals: those of `create`, "not_found" and "condition".
  - `withPrivate?`: Adds the fields marked `private` to the answer, such as the private link of a new record.
- `upsert(key, values, options?)`: Changes the record that has this key, or creates it. In a page it never touches anyone else's: that
  is "duplicate". Safe to repeat. Refusals: "invalid", "out_of_range", "duplicate" on
  another rule or if someone is paying for this one, "full".
  - `accountId: string`
  - `withPrivate?`: Adds the fields marked `private` to the answer, such as the private link of a new record.
- `delete(id, options?)`: Frees its place. Staff still find it in Studio for 30 days, unless you say `forever: true`. It
  gives no money back: `site.payments.refund({ bookings: id })` does both. Open bills for it
  close, and a subscription that pays for it stops. Money that was already on its way goes back.
  Refusals: "not_found", "condition", "in_use".
  - `forever?: boolean`: Keeps nothing of the record: not in Studio, and none of its files. It also takes what
    `whenDeleted: "delete"` deletes with it, and a record that was deleted before. For what you
    promised to forget, such as personal details after a year.

### Options of `update` and `delete`

- `if?`: Changes nothing unless the stored record matches, as in `{ if: { status: "open" } }`.

### How much is left

- `left`: How many places are left, by the collection's `capacity`. With several rules it is what one
  more record may take: 0 if any of them is full, and otherwise the fewest that `counts` leaves,
  or the smallest number if none has `counts`. For a period it is the fewest at any moment in it.
  Places that are held while someone pays are taken. `site.data` leaves out those that the visitor
  holds, so somebody who goes back from the payment page can choose the same again. Use it in a
  page, and `site.system.data` in a handler. Many calls at once are one query. If a rule has a `name`, `left("bus")` and `left("tables", { tableId })` ask
  about that one alone.

### In `site.batch`

Writes inside `site.batch`. Nothing is saved until the end, and there are no reads.

- `create(values, options?)`: Returns the ID it will have, so that later writes can point at it.
  - `accountId: string`
  - `id?: string`: Only for a record that something else knows by an ID already: one that you move here, or one that
    a caller may send twice. The second time is refused as "duplicate". Leave it out otherwise.
- `update(id, changes, options?)`
- `upsert(key, values)`
  - `accountId: string`
- `delete(id, options?)`
  - `forever?: boolean`: Keeps nothing of the record: not in Studio, and none of its files. It also takes what
    `whenDeleted: "delete"` deletes with it, and a record that was deleted before. For what you
    promised to forget, such as personal details after a year.

## What a read brings, beside the fields

[Read the guide](./content.md)

### Every record

- `id: string`
- `version: string`: Changes on every save. `{ if: { version } }` refuses a change to anything newer.
- `createdAt: Date`
- `updatedAt: Date`

### Every record of `records()`

- `paymentId: string | null`: The payment that created it, or `null`. Pakshi fills it in.

### Every entry of `content()` and `single()`

- `id: string`
- `publishedAt: Date`
- `language: Language`: The one that its texts are in, for `<article lang={entry.language}>`.
- `languages: Language[]`: The languages in which it is published.

### Every entry with a `path`

- `url: string`: The full address of its page, from `path`.
- `seo: Seo`: What search engines and social media show. The page of the entry has it by itself, and `seoHead` from `pakshi/react` puts it on another one.

### `entry.seo`

Staff can fill it in under every entry with a page. What they leave empty comes from its first text and picture.

- `title: string`
- `description: string`
- `image: ImageValue | null`
- `url: string`
- `languages`: The same page in the other languages in which it is published.
  - `language: string`
  - `url: string`

### A picture

- `url: string`
- `alt: string`
- `width: number`
- `height: number`
- `focus`: The point to keep in view when the picture is cut, from 0 to 1, from the left and from the top.
  - `x: number`
  - `y: number`

### A file

- `url: string`: A public file has an address for everybody. Any other asks each time whether whoever opens it may
  read the record or the entry, so a handler can put it into an email to them. What `site.system`
  reads in a page also opens for a day in that browser without this question.
- `name: string`
- `type: string`
- `bytes: number`

### Formatted text

Text with headings, links, lists and pictures. Show it with `<RichText value={...} />`.

- `type: "rich-text"`
- `plain: string`: The same words without formatting, for feeds, search and descriptions.

### What `markdown()` and `html()` make

Formatted text that your code wrote with `markdown()` or `html()`.

- `type: "rich-text"`
- `plain: string`: The same words without formatting.

### A transcript

What was said in a video or a recording, and when.

- `lines`: Somebody says the line from the second `at` until the second `end`.
  - `at: number`
  - `end: number`
  - `text: string`
- `plain: string`
- `url: string`: The subtitles as a file, for `<track kind="captions" src={...} />`.

### An address

Where somebody lives or a parcel goes. What they left out is an empty text.

- `name: string`
- `line1: string`: The street and the number.
- `line2: string`
- `city: string`
- `region: string`: A state, province or county, as its code where the country has codes: "RJ", "OR", "VIC".
- `postcode: string`
- `country: string`: Such as "IN".
- `phone: string`
- `lines: string[]`: All of it as the post there writes it, with the name and the country, for a page or a label.

### A private link

- `token: string`: The secret part. Look the record up with it.
- `url: string`: The whole address, to put in an email.

## Money

[Read the guide](./payments.md)

### `money(25, "GBP")`

### Calculate

- `add(first, rest)`: It throws if the amounts aren't in one currency.
- `subtract(from, amount)`: What is left, such as the rest after a deposit. It throws below zero.
- `times(amount, factor)`: Rounds half up. `money.times(price, 0.9)` takes 10% off.
- `zero(currency)`: Nothing, in this currency.

### An amount

- `minorUnits: number`: In the smallest unit of the currency: 2500 is £25.00, and 2500 is ¥2,500. For sums, never for people.
- `currency`
- `text: string`: Ready to show, in the site's own format: "£25.00" or "₹4,999".

## `site.accounts` and `site.system.accounts`

[Read the guide](./accounts.md)

### `site.accounts`, for the visitor

- `current()`: The visitor's account, or `null` if they aren't signed in. For what only somebody with an account may
  do, write `signedIn: true` on the query or the action. A field with `visitor: "hidden"` isn't in it.
  `site.system.accounts.get({ id })` has it.
- `save(changes)`: Changes the visitor's own account, for a form on a page of your own. It takes `name`, `phone`,
  `language` and the fields that people fill in themselves. A field with `visitor` or `changeNeeds` is
  refused, and the email address has a page of its own, because the new one needs a code.
  - `name?: string | null`
  - `phone?: string | null`
  - `language?`: In which language of the site they get their emails.
- `signIn: SignIn`: For a sign-in page of your own. Name it in `pages: { signIn: "/welcome" }`.
- `passkeys: Passkeys`: Where the visitor can sign in without a code. `useNewPasskey` of `pakshi/react` adds one.
- `signOut(options?)`: Signs the visitor out, for an action. With `everywhere`, on all their phones and computers.
  - `everywhere?: boolean`

### `site.system.accounts`, for the business

- `get(who)`: An account by its ID or its email, or `null`. Somebody who only ordered has none.
  - `id: string`
  - `email: string`
- `list(options)`: One page of all accounts, the newest first. For who may open something, use
  `site.system.access.holders`.
  - `where?`: As in `{ city: "Leeds", name: { contains: "ann" }, wantsLetters: true }`. Every line must match.
    - `id`
    - `email`
    - `name`
    - `phone`
    - `language`
- `list()`: @deprecated
- `all(options?)`: All of them: `await` it for a list of up to 1,000, or loop with `for await`.
  - `where?`
    - `id`
    - `email`
    - `name`
    - `phone`
    - `language`
- `add(person, options?)`: For someone who hasn't signed in yet, such as a caller. They sign in with this email later. Pass
  your own required account fields too. If they have an account, you get that one, unchanged. If
  they only ordered before, they get an account, and these values fill in what is missing.
  - `email: string`
  - `name?: string | null`
  - `phone?: string | null`
  - `language?`: In which language of the site they get their emails.
  - `invite?`: Sends the invitation that Studio sends: an email that says how to sign in, with a link. Nobody
    who had an account gets one, so a handler can run again.

    Say who invites with `from`, as in "Mira Lal has made you an account". A `subject` and a
    `text` of your own stand in place of the usual ones. The button and how to sign in stay.
    - `from?: string`: Who invites, such as a teacher. Without it, the site does.
    - `subject?: string`
    - `text?: string`: Plain paragraphs.

  - `isSomebodyElse?: boolean`: Also adds somebody whose mailbox a blocked person reads too, such as a child with
    `family+asha@`. Without it, `add` refuses them with `not_allowed`. Only pass it if a person
    decided that it is somebody else.
- `update(id, changes)`: Changes everything but the address, also what the person can't change themselves.
  - `name?: string | null`
  - `phone?: string | null`
  - `language?`: In which language of the site they get their emails.
- `block(id)`: Keeps somebody out, also if the site is open to their address, and signs them out everywhere.
  What is theirs stays. `get` and `list` don't give them any more, and `add` refuses them. Nobody
  can make a new account in the same mailbox either, such as with `ann+2@`. Accounts that are there
  already go on. It answers with every address that they have had, for lists of your own.
- `unblock(id)`: Lets them sign in again.

### An account

Someone who can sign in on the website. Never a member of staff.

- `id: string`
- `email: string | null`: `null` for somebody who never gave one. They can't sign in.
- `name: string | null`
- `phone: string | null`
- `language: string | null`

## `site.access` and `site.system.access`

[Read the guide](./access.md)

### `site.access`, for the visitor

- `has(collection, id)`: Whether the visitor may open this. `false` if they aren't signed in. `has("recipes", "all")` asks whether they may open everything in it.

### `site.system.access`, for the business

- `has(collection, id, whose)`: Whether this account may open an entry, or everything with "all".
  - `accountId: string`
- `holders(collection)`: Everyone who may open something in this collection now, one row for each person.
- `give(access)`: Gives access without a payment. An empty list is refused as "invalid".
  - `accountId: string`
  - `opens`
  - `until?: Date`
- `end(access)`: Ends what `give` or staff gave. It leaves paid access alone: refund the payment for that.
  - `accountId: string`
  - `opens`

### What `holders` brings

- `account`
- `grants: [Grant, ...Grant[]]`: One for each payment, subscription or gift, oldest first.

### One reason in `grants`

- `opens: string`: An ID, or "all".
- `since: Date`
- `until: Date | null`: When it ends, or `null` if it doesn't. For a subscription, the end of what is paid for.

## `site.payments`

[Read the guide](./payments.md)

### Methods

- `start(payment)`: Sells one thing at the price that you pass. Send the visitor to `url`. If they go back and start
  again, the new one replaces the old. With nothing to pay, `url` is `returnTo`: the amount is zero,
  or a sale that only `opens` things opens nothing that they don't have for good, or they already
  have a subscription with the same record or access, amount and period. A gift is always charged.
  If they own it but still pay for a bigger plan, `url` is a page that offers to stop that plan. A
  sale that `creates` something for nothing needs an email, from the account or from `buyer`. From
  `site.system`, the buyer signs in at the `url` if they must. Refusals: "invalid", also for
  a zero amount with `every`, "cannot_pay" while the live site has no keys of the payment provider,
  and from `creates` "duplicate" and "full".
- `get(id)`: `site` finds what the visitor bought, and `site.system` any. What they paid for somebody else is
  there without its `buyer`, for a page that thanks them.
- `list(record)`: The money for this record that arrived or is on its way, with renewals, oldest first. Take
  `refunded` off when you add it up. In a page, for a record of the visitor's own, what somebody else
  paid is there without its `buyer`. For any other record, only what the visitor bought.
- `all(options?)`: Every payment that arrived from `from` until before `until`, oldest first, for a report or a
  bookkeeper. Leave both out for all. `refunds` says what went back and when, so that a month can
  count the refunds of that month, also of older payments. `site` finds only what the visitor paid,
  and `site.system` everybody's, or those of one account. Of a free sale the amount is zero.
  - `from?: Date`
  - `until?: Date`
  - `accountId?: string`
- `bills(record)`: The bills for this record that are still open, each with the `url` where it is paid. In a page, those for a record of the visitor's own, and those that they started.
- `refund(paymentOrRecord, options?)`: `refund({ bookings: booking.id })` cancels a record. It removes the record and those that go with
  it, and gives back all that was paid for them. If nothing was, it only removes them. If a
  subscription pays for it, that is over, and of its payments only the last goes back.
  With `{ amount, keep: false }` it cancels the same way and gives back only this much. With
  `{ amount, keep: true, once }` it gives back this much, and nothing is removed and nothing ends.

  `refund(payment.id)` gives back one payment, ends the access it gave and cancels every record that
  it created, as above. This cancels an order of several records. For a payment of a subscription, it
  gives back that period only, and is "invalid" if that would take other payments back with it. If that is the one that runs now, the subscription is over. A
  record that a subscription created is then cancelled, and one that was there before stays. With `keep: true` or `{ amount, once }`, it gives back money and nothing else.

  Places are free at once. The money follows, and staff see it in Studio if a bank refuses. Safe to
  repeat. Refusals: "invalid" for another currency, for more than is left, and for one record of
  several that were bought together, without an `amount`. In a page, it gives back only what the visitor
  paid, and cancels only a record of their own, or one without an owner that they bought. Any other
  is "not_found".

- `subscriptions(of)`: The visitor's subscriptions, or with `site.system` those of one account. It leaves out those that are over, and what an extension sold.
- `cancel(subscriptionId)`: Stops the next renewal. What is paid for lasts until `paidUntil`. A visitor can only stop their own: any other is "not_found".

### Options of every `start`

- `title: string`: What the buyer reads on the payment page and the receipt.
- `taxCode?: string`: What the tax office calls it, such as the SAC code `"999293"` in India. It stands on the invoice.
- `amount`: In a currency that `payments` names. Read the price on the server, never from the browser.
- `` returnTo: `/${string}` ``: Only buyers who paid, or whose payment is on its way, come here. It gets `?payment=<id>`. Others return to the page they came from. Never put a private link's token in it: anyone who has the `url` ends up here.
- `buyer?`: If you know it already. Pakshi asks for what is missing.
  - `name?: string`: It stands on the invoice.
  - `email?: string`
  - `address?`: For the invoice, and for a tax that depends on where the buyer is, as GST in India. Then a country and a state such as `{ country: "IN", region: "MH" }` are enough, and Pakshi asks for them if you leave them out.
    - `country: string`
    - `region?: string`
    - `line1?: string`
    - `line2?: string`
    - `city?: string`
    - `postcode?: string`
- `metadata?: { [key: string]: string }`: Your own notes, which every event about this payment brings back.

### To sell something once

A payment that happens once.

- `creates?`: What to save once it is paid, as in `{ bookings: { classId } }`: a booking, a ticket, an entry.
  A list saves several, all or none, and an empty list is refused. Pakshi checks `unique` and
  `capacity` now and holds the place while the visitor pays, for about half an hour. No read shows
  the record until the money is there. If they don't pay, the place is free again. If the
  collection has `owned: true`, the visitor must be signed in.
- `opens`: What the buyer may open once it is paid. They must be signed in. An empty list is refused.
- `until?: Date`: When that access ends: a season, a week.

### To sell something that renews

A payment that comes back every week, month, quarter or year. A new one takes over from the one that pays for the
same record. It takes over from one without a record if it opens all that the old one does, or, when
it has no record itself, if the old one opens all that it does. So a bigger or a smaller plan is one
call. If the new one opens more, or goes to a longer period, such as from month to year, it starts now, and Pakshi takes the
unused time of the old one off its price. Everything else starts when what they paid for ends, also
a new price for the same thing.

- `first?`: What the first period costs instead of `amount`: less as an introduction, more with a fee
  for joining, or zero for a free trial. It isn't for somebody whose new plan takes over from one
  that still runs, also if they stopped that one. They pay `amount`. Whoever comes back later gets
  it again, so look first whether somebody had it, as in `site.payments.all()`.
- `times?: number`: The number of payments that make up the whole price, as in `times: 3` with `every: "month"`. `amount`
  is one of them. After the last one nothing more is charged, and what they bought is theirs for
  good: `opens` stays open, and a record from `creates` stays.
- `every?: Every`: A gift or a fee that sells nothing, once or again and again.
- `creates?`: One record, such as a locker or a place in a club. Pakshi deletes it when no subscription pays for it any more.
- `opens?`: What the buyer may open while they pay. They must be signed in.

### To take money for a record that exists

Money for a record that exists.

- `for`: The record, as in `{ stays: stay.id }`. Refunding it gives this back too. In a page, only its
  owner can name it. `site.system` starts it for anybody else, and anybody can pay at the `url`.
- `first?`: What the first period costs instead of `amount`: less as an introduction, more with a fee
  for joining, or zero for a free trial. It isn't for somebody whose new plan takes over from one
  that still runs, also if they stopped that one. They pay `amount`. Whoever comes back later gets
  it again, so look first whether somebody had it, as in `site.payments.all()`.
- `times?: number`: The number of payments that make up the whole price, as in `times: 3` with `every: "month"`. `amount`
  is one of them. After the last one nothing more is charged, and what they bought is theirs for
  good: `opens` stays open, and a record from `creates` stays.
- `every: Every`: A payment for it that comes back. The record stays when the subscription is over, unless a
  subscription created it. If the record has `owned: true`, only its owner can pay, signed in.
  Somebody who pays two fees has two records. Until the buyer agrees, starting it again keeps the
  `url` and takes the new terms, as with a bill.
- `opens?`: What the buyer may open while they pay. They must be signed in.
- `once: string`: Its name within the record, as in "stable:2027". Under one name it is sold a single time, whole
  or in parts. Starting it again leads to the plan while it runs, and to `returnTo` once it is paid.

### Options of `refund` for a record

- `amount`: Gives back only this much, the newest payment first. Zero keeps all the money.
- `keep: false`: Cancels it.
- `once: string`: Gives it back a single time, as in "shower".

### Options of `refund` for a payment

- `keep: true`: Gives this one payment back, and leaves the records and the access.
- `amount`: Gives back a part, and leaves the records and the access.
- `once: string`: Gives this part back a single time, as in `"late:" + order.id`.

### A payment

- `id: string`
- `title: string`
- `amount`
- `status: "unpaid" | "processing" | "paid" | "failed" | "refunded"`: "processing" means that the buyer has paid and the bank hasn't answered. It can take days.
- `refunded`: What goes back, also while it is on its way. The status is "refunded" once it is everything.
- `paidAt: Date | null`: When the money arrived, or `null` until then.
- `buyer`
  - `name: string | null`
  - `email: string`
- `accountId: string | null`: `null` for a guest.
- `opens: Opened | null`
- `once: string | null`: The name of the bill that it paid, as in "rest", or `null`.
- `for: For | null`: The record that it was for, as in `{ stays: "..." }`, or `null`. The records that it created are in `created`.
- `metadata: { [key: string]: string }`
- `subscription`: Set when the payment belongs to a subscription.
- `renewal: boolean`: True from the second payment of a subscription on.

### A subscription

An agreement to pay again and again.

- `id: string`
- `title: string`
- `amount`
- `opens: Opened | null`: What the buyer may open while they pay, or `null`.
- `for: For | null`: The record that it pays for, as in `{ lockers: "..." }`, whether it created it or not.
- `every: Every`
- `paidUntil: Date`: The end of what is paid for. Access lasts until then, and 7 days more after a failed payment.
- `pausedUntil: Date | null`: Staff paused it. Until then it opens nothing, and nothing is charged. `paidUntil` is later by as long as that.
- `renewal: "automatic" | "by_link" | "off" | "paid"`: "automatic", or "by_link" when the bank wants the buyer's approval each time, so Pakshi emails
  them. "off" means that it was cancelled and stops at `paidUntil`. "paid" means that the last part of
  a price is paid, so nothing more is charged and it stays for good.
- `parts`: For a price in parts, how many payments are made, as in `{ paid: 2, of: 3 }`. Otherwise `null`.
  - `paid: number`
  - `of: number`
- `lastPaymentFailed: boolean`
- `manageUrl: string`: Where the buyer cancels or changes the card, without signing in. Until `paidUntil` they can also change their mind there. Pakshi's receipts have it too. For emails to that buyer only.

### An open bill

A bill that nobody has paid yet.

- `title: string`
- `amount`
- `url: string`: Where it is paid.

## `site.shop`

[Read the guide](./shop.md)

### `site.shop`, for the visitor

- `cart`: The visitor's cart. Every method returns the cart as it is now, in this language.
  - `get(options?)`
  - `add(variantId, quantity?, options?)`: Adds to what is there. A `note` is the buyer's wish for this line, such as the words on a cake.
    - `note?: string`
  - `set(lineId, quantity, options?)`: Sets the number. 0 takes it out.
  - `applyCode(code, options?)`: An unknown code sets `codeProblem`. An empty text removes the code.
- `checkout(options)`: Holds the stock and returns the page where the buyer gives an address, chooses delivery and pays.
  That page also tells them about anything that sold out or changed its price.
  - `` returnTo: `/${string}` ``: Gets `?order=<id>`.
- `orders`
  - `get(which)`: An order of the visitor's own. Anybody else's is `null`.
    - `id: string`
  - `mine()`: The orders of the visitor's account, newest first.

### What `site.system.shop` has too

What `site.shop` and `site.system.shop` both have.

- `products`
  - `get(which, options?)`
    - `slug: string`
    - `id: string`
  - `list(options)`: One page of them, at most `limit`, the newest first.
    - `category?: string`: The `slug` of a category.
    - `search?: string`
  - `list()`: @deprecated
  - `all(options?)`: All of them: `await` it for a list of up to 1,000, or loop with `for await`.
    - `category?: string`: The `slug` of a category.
    - `search?: string`
- `categories(options?)`: All of them, in the order of their titles, for a menu.

### `site.system.shop`, for the business

For the business.

- `orders`
  - `get(which)`: Any order.
    - `id: string`
  - `list(options)`: One page of the orders, at most `limit`, the newest first. Some may still wait for their money.
    - `status?: Order["status"]`
  - `list()`: @deprecated
  - `all(options?)`: All of them: `await` it for a list of up to 1,000, or loop with `for await`.
    - `status?: Order["status"]`
  - `send(which, options?)`: Says that a paid order is on its way, as staff do in Studio. The buyer gets the email with the
    link. It is refused as "condition" if the order was sent, collected or cancelled already, if nobody
    has paid it, and if the buyer collects it, so that its `address` is `null`.
    - `id: string`
    - `trackingUrl?: string`
  - `cancel(which)`: Cancels a whole order and gives all of its money back. What wasn't sent can be bought again.
    Your handlers hear "order.cancelled". A second time changes nothing.
    - `id: string`

### A product

- `id: string`
- `slug: string`
- `title: string`
- `description: RichTextValue`
- `images: ImageValue[]`
- `categories: Category[]`
- `from: Money`: The lowest price of its variants.
- `options`: Such as [{ name: "Size", values: ["S", "M"] }]. Empty when there is one variant.
  - `name: string`
  - `values: string[]`
- `variants: Variant[]`

### A variant

- `id: string`
- `options: { [name: string]: string }`: Such as { Size: "S" }.
- `price: Money`
- `was: Money | null`: The price before a sale, or `null`.
- `image: ImageValue | null`: The picture of just this one, such as the red jumper, or `null`.
- `inStock: boolean`

### A category

- `slug: string`: Names it in an address, and in `products.list({ category })`.
- `title: string`

### The cart

- `lines`
  - `id: string`
  - `variantId: string`
  - `title: string`
  - `options: { [name: string]: string }`
  - `image: ImageValue | null`
  - `quantity: number`
  - `total: Money`
  - `problem: string | null`: What to tell the buyer, such as "Only 2 left", or `null`.
  - `note: string | null`
- `count: number`: The number of things in it.
- `discount`
  - `code: string`
  - `amount: Money`
- `codeProblem: string | null`: What to tell the buyer about the code they typed, or `null`.
- `total: Money`: For what can be bought now, without delivery, which the buyer chooses at checkout.

### An order

- `id: string`
- `number: string`: Short, for people: "1042".
- `status: "unpaid" | "paid" | "sent" | "collected" | "cancelled"`: `unpaid` while its money is on its way, or if staff wrote down money that never came.
- `lines`
  - `title: string`
  - `options: { [name: string]: string }`
  - `quantity: number`
  - `returned: number`: How many of them came back.
  - `note: string | null`
  - `total: Money`: What the buyer paid for all of them, after the discount.
- `discount`
  - `code: string`
  - `amount: Money`
- `delivery: Money`
- `total: Money`
- `address`: Where it goes, or `null` if the buyer collects it.
- `buyer`
  - `name: string`
  - `email: string`
- `accountId: string | null`
- `trackingUrl: string | null`
- `createdAt: Date`

## `site.menus`

[Read the guide](./content.md)

### Methods

- `get(name, options?)`: What staff have put into this menu, in their order. A page that isn't online in this language is
  left out, together with what is below it. The label is the title of the page, unless staff wrote
  another one.

### What `get` returns, one for each entry

- `label: string`
- `url: string | null`: `null` for a heading that only has `items`.
- `items: MenuLink[]`

### What is in `items`

- `label: string`
- `url: string`: A page of the site, or the address that staff gave.

### One of `menus` in the definition

A menu that staff arrange.

- `label: string`: What staff read, such as "Main menu".
- `default?`: What is in it until staff change it for the first time, with at most two levels. They can go back
  to this at any time.
  - `page: string`: A `single()` that has a path. It is left out until staff publish it.
  - `label?: MenuLabel`: Without it, the title of the page.
  - `` path: `/${string}` ``: An address of the site. With a language in it, write "/$language/news".
  - `items`
    - `page: string`: A `single()` that has a path. It is left out until staff publish it.
    - `label?: MenuLabel`: Without it, the title of the page.
    - `` path: `/${string}` ``: An address of the site. With a language in it, write "/$language/news".

## `site.search`

[Read the guide](./search.md)

### Methods

- `find(words, options?)`: The entries that answer this best, best first, each with the words that do. It understands
  questions and other words for the same thing. Empty when nothing comes close. Call `site.rateLimit`
  before it. Pakshi keeps no record of what people ask.

  With several languages, as in `{ language: ["fr", "en"] }`, it is one list, and each entry is in
  the language that answers best.

- `like(entry, options?)`: What is most like this entry, for "More like this", as in `like({ talks: talk.id })`.

### Options

- `in?`: Only these collections.
- `limit?: number`: At most this many, up to 20. The default is 10.

### A result

- `collection: Name`
- `language: Language`: The language of `entry` and `passage`.
- `entry: Entry`
- `passage`: The sentences that match best.
  - `text: Text`: `null` if they are in a private field. Say who may read them.
  - `field: string`: The name of the field that they are in.
  - `at: number | null`: Seconds into the talk, from a transcript, or `null`.

## `site.system.email`

[Read the guide](./email.md)

### Methods

- `send(message)`: Returns once it is queued. In src/handlers, a repeated run doesn't send it again. Pass `once` to
  send it a single time across different runs, as in `once: "reminder:" + guest.id`.
  - `subject: string`
  - `text: string`: Plain paragraphs. An empty line starts a new one. Pakshi adds the site's name and turns web addresses into links.
  - `replyTo?: string`
  - `unsubscribe?: string`: For letters to many people: the address of a page where this reader stops them, as in
    `reader.link.url`. Gmail and others then show a button of their own, which sends a POST there
    without cookies, so that page needs a server route that answers it. Name the address in `text` too.
  - `once?: string`
  - `secret?: boolean`: For what only the reader may know, such as a code of your own. If the email fails, staff then see
    who didn't get it and not what it says, and they can't send it again. Pakshi does the same
    with its own codes and links. Refusals: "too_many", if it can't be sent just now.
  - `to`: An address, or "staff" for the people who run the site. They choose in Studio who gets these.

## Events and workflows

[Read the guide](./events-and-jobs.md)

### Events for `site.on`

- `content.published`: Staff published an entry, or its time came.
- `form.submitted`
- `account.created`: Somebody can sign in from now on, because they joined or somebody added them.
  - `account`
- `account.joined`: They signed in for the first time. It comes once for each person.
  - `account`
- `account.deleted`: A person is gone, also one without an account. Pakshi has already stopped their subscriptions and deleted the records that they owned.
  - `accountId: string`
- `access.started`: They could not open this before, and now they can.
- `access.ended`: No payment, subscription or gift opens it any more.
  - `reason: "refunded" | "not_renewed" | "payment_failed" | "removed" | "expired"`
- `payment.paid`: Money arrived for something you sold with `payments.start`. Every renewal sends it too. Shop orders send "order.paid" instead, and what an extension sells sends the extension's own event.
  - `payment`
  - `created`: The records from `creates`. On a renewal, all lists are empty.
- `payment.refunded`: Money went back, all of it or a part.
  - `payment`
  - `removed`: The records as they were. Reads don't find them any more.
- `subscription.payment_failed`: A renewal didn't go through. Pakshi has already emailed the buyer a link to change the card, and tries again for 7 days.
  - `subscription`
  - `buyer: Payment["buyer"]`
  - `accountId: string | null`
- `subscription.cancelled`: It won't renew. What is paid for lasts until `paidUntil`.
  - `subscription`
  - `buyer: Payment["buyer"]`
  - `accountId: string | null`
- `subscription.ended`: It is over: cancelled and used up, not paid after 7 days, or at once when it was refunded or its record went. Not sent when another one took over.
  - `subscription`
  - `buyer: Payment["buyer"]`
  - `accountId: string | null`
  - `removed`
- `order.paid`
  - `order: Order`
- `order.cancelled`
  - `order: Order`

### What `access.started` and `access.ended` bring

- `account`
- `collection`
- `entryId: string`: The ID of the entry, or "all".

### `step` in a workflow

A run that waits for more than a few minutes goes on with the code that is live when it wakes up,
after a deployment or a rollback too. `run` then starts from the top, and each finished step gives
its answer again, found by its name. So while runs are open, keep the names of their steps, and
what the answers hold. For other steps, add a workflow with a new name, and keep the old one until
its runs are done. What is outside of a step can run several times.

- `do(name, run)`: Keeps the answer, so a finished step isn't done again. If the server stops halfway, it does run
  again, so make it safe to repeat. If it throws, it is tried again for almost six hours. Then the
  run fails, and staff can start it again from this step. A refusal is thrown at once. The answer
  can hold data such as dates and amounts, up to 1 MB, and no `Response`.
- `sleep(name, until)`

### What `site.workflow` returns

- `start(input, options)`: The same `id` starts it only once. Any text works, such as an event's `eventId`, and another
  workflow can use it too. It is forgotten some days after the run ended, 3 at the earliest, and
  then it starts the workflow again.
  - `id: string`

## Refusals

[Read the guide](./records.md)

### `refused(error, ...codes)`

Tells a refusal from a fault, in a `catch`. Name the codes that you handle, and throw everything
else again.

### The error

An error that a visitor or a colleague caused. Nothing was saved.

- `code`
- `fix: string`: What to do about it, for you and not for the visitor.
- `collection: string | null`: The collection that refused, which is useful after `site.batch`.
- `rule: string | null`: The `name` of the rule in `capacity` that is full, if you gave it one.
- `fields: { [name: string]: string }`: What is wrong, by field. Empty when no field is to blame.

### The codes

- `"invalid"`: A value breaks a rule of its field. `fields` says which.
- `"duplicate"`: A `unique` rule already has a record with these values, or someone is paying for one.
- `"condition"`: `if` didn't match, usually because someone else was first.
- `"out_of_range"`: A number would pass its `min` or `max`.
- `"full"`: The collection's `capacity` is reached.
- `"not_found"`
- `"in_use"`: Something else still points at it.
- `"too_many"`: From `site.rateLimit`, and from an email with `secret` that can't be sent just now.
- `"not_allowed"`: Only in a button: whoever pressed it may not do this in Studio either.
- `"second_step"`: Only in a button: whoever pressed it has to sign in with a code from their phone first.
- `"cannot_pay"`: The site is online, and nobody can pay yet. `pakshi deploy` says which keys are missing.

## Queries and actions

[Read the guide](./actions.md)

### `query(options)`

What a page reads. Export it from a file in `src` that has only queries and actions, and call it in
a loader. It runs on the server. What it returns goes to the browser, so return what the page shows.
Pakshi checks the input before `run`. `return notFound()`, from the router, shows the page for what
isn't there. A `File` that it returns is saved by the browser: a CSV, a PDF. Anybody can call it with
any input, also without your page, so for `src/handlers` write a plain function.

```ts
export const oneClass = query({
  input: { slug: field.text() },
  run: async ({ input }) => (await site.data.classes.get(input)) ?? notFound(),
});
```

### `action(options)`

What a page does. Export it from a file in `src` that has only queries and actions, and give it to
`useAction` or `<ActionForm>`. It runs on the server. Write what should happen. A refusal on the
way, such as a full class, stops it and comes back to the page as the answer. What `run` saved
before that stays: check first, and put writes that belong together into one `site.batch`. Anybody
can call it with any input, also without your page, so for `src/handlers` write a plain function.

```ts
export const book = action({
  signedIn: true,
  input: { classId: field.text() },
  refusals: { too_late: "Booking closes the day before the class." },
  run: async ({ input, refuse }) => {
    const found = await site.data.classes.get({ id: input.classId });
    if (!found) return refuse("not_found");
    if (found.day <= site.today()) return refuse("too_late");
    await site.data.bookings.create({ classId: found.id });
    return go("/bookings");
  },
});
```

### Options of `query`

- `input?`: What the page passes, described with `field`.
- `signedIn?`: Only for somebody who is signed in. Pakshi asks before `run`, and sends anybody else to sign in and back.
- `run`: Gets the `input`, and the `account` with `signedIn: true`. What it returns goes to the page.

### Options of `action`

- `input?`: What the page passes, described with `field`. Pakshi checks it, and `<ActionForm>` shows what is wrong beside each input.
- `signedIn?`: Only for somebody who is signed in. Pakshi asks before `run`, so nothing has happened yet for
  anybody else: they sign in, and the action is done with what they typed.
- `refusals?`: Reasons of your own to say no, each with the sentence for the visitor:
  `{ too_late: "Bookings close an hour before." }`. With one of Pakshi's codes, it stands in place of
  Pakshi's sentence: `{ full: "The last place has just gone." }`. That for `sign_in` stands on the
  sign-in page and says what goes on afterwards: `{ sign_in: "Sign in, and your place is booked." }`.
- `limit?`: How often one visitor may do it. More is refused as "too_many".
  - `times: number`
  - `per: "minute" | "hour" | "day"`
- `refresh?: boolean`: Say `false` for something that the page doesn't show, such as how far somebody has watched. The page
  then keeps its data. Otherwise it reads everything again, also after a refusal: "full" is often news.
- `run`: Gets the `input`, `refuse`, and the `account` with `signedIn: true`. Return `go(...)` to lead the visitor on.

### `refuse` in `run` of an action

Stops the action with one of its own `refusals`, or with "not_found" or "sign_in", which Pakshi words
itself. Nothing after it runs. An object says what is wrong with each input, as in
`refuse("wrong", { email: "Nobody here has this address." })`. With a code of your own, a text takes
the place of the written sentence, for what only this moment knows:
`refuse("full", "There are only 2 places left.")`. The visitor reads it, so write it in their language.

### What an action answers

What an action answers: what `run` returned, or why it stopped.

- `ok: false`
- `value: Value`
- `go: string | null`: Where the visitor goes now, or `null`. In the browser they are on their way already.
- `code: PageRefusalCode | Codes`
- `message: string`: For the visitor, in their language.
- `fields: { [name: string]: string }`: What is wrong, by the name of the input. Empty when no input is to blame.

### `go(to)`

After the action, the visitor goes here: to a page of the site, such as "/thanks", or to another
address. What `site.payments.start` and `site.shop.checkout` give can be returned as it is.

### `<ActionForm>`

A form that runs an action. It works without JavaScript. On a mistake it keeps what the visitor typed,
says what is wrong with each input, and goes to the first one. If the visitor has to sign in first, it
goes on by itself afterwards.

```tsx
<ActionForm action={book} values={{ classId }} thanks="See you there!">
  {(form) => (
    <>
      <input {...form.field("note")} aria-label="A note for the teacher" />
      {form.errors.note}
      <button disabled={form.pending}>Book</button>
    </>
  )}
</ActionForm>
```

- `action`: What it runs.
- `values?`: What the visitor doesn't type, such as the ID of the class. It also tells several forms of one
  action from each other, and after a sign-in it says which one goes on. So it has to be the same each
  time that the page opens. What stands in an input at first is its `defaultValue`.
- `thanks?: string`: Shown in place of the form when it worked. An empty line begins a paragraph. Without it, the form
  empties and stays, and `form.done` is true.
- `showThanks?: (text: ReactNode) => ReactNode`: Your design around that text, as in `(text) => <div className="card">{text}</div>`.
- `children`: Your inputs and the button, as a function that gets `form`.

### What `<ActionForm>` and `<Form>` give to your inputs

What `<ActionForm>` and `<Form>` give to your inputs.

- `field(name)`: The attributes of one input, from its field: `<input {...form.field("email")} />`. It has the name,
  the type, `required`, the limits and what the visitor typed last, and a screen reader says what is
  wrong with it. For a label, use its ID: `<label htmlFor={form.field("email").id}>`. For a choice of
  several, use `option`.
- `option(name, value)`: The same for one radio button or one box of a choice, with its value:
  `<input {...form.option("size", "Large")} />`.
- `errors`: What is wrong with each input, in the visitor's language. Show it beside the input.
- `refused`: Why nothing was saved, when no single input is to blame: "This class is full." What you don't show
  of this and of `errors` stands below your inputs.
  - `code: PageRefusalCode | Codes`
  - `message: string`
- `pending: boolean`
- `done: boolean`: Whether it has just worked, for a form that stays: `<output>{form.done && "Saved."}</output>`. A
  screen reader says what comes into an `<output>` that is there already.

### `useAction(action)`

Calls an action from a component, for something that isn't a form. `run` waits until the page has its
new data, so "Thank you" never stands above old rows. It follows `go`. An action with
`signedIn: true` sends somebody who isn't signed in to do that and back, and then they press again.
`<ActionForm>` keeps what they typed and goes on by itself, also with nothing in it but a button.

### What `useAction` gives

- `refused`: Why the last call saved nothing, with a `message` for the visitor. `null` after one that worked.
  - `ok: false`
- `value`: What the last call returned, if it worked.
- `run`: Does it, and gives the answer. It never fails, also without a connection.
- `pending: boolean`: True from the click until the page is fresh.

### `useQuery(query, input)`

Reads with a query from a component, for what changes while the page is open: a search box, "Show
more". It keeps what it had until the new data is there, and reads again after every action on the
page. Only if the first reading fails, the page shows its `errorComponent`. What a page shows first
belongs in its loader.

### What `useQuery` gives

- `data`: `undefined` until it is there.
- `pending: boolean`: True while something newer is on its way.
- `error: Error | null`: Why the last reading brought nothing, such as a lost connection. `data` is then what was there before.

## `pakshi/react`

[Read the guide](./pages.md)

### `<Form>`

Sends its inputs to a collection made with form(). Name each input after its field. If staff added
questions, it shows them between your inputs and the button. It works without JavaScript.

- `to`: The name of a collection made with `form()`.
- `button: ReactNode`: Such as `<button>Send</button>`.
- `thanks: string`: Shown instead of the form after it was sent. Staff can write another text in Studio. An empty
  line begins a paragraph.
- `showThanks?: (text: ReactNode) => ReactNode`: Your design around that text, whoever wrote it, as in `(text) => <div className="card">{text}</div>`.
- `children`: Your inputs, or a function that gets `form.field("name")` for them, with everything from their field.

### `<Image>`

Shows a picture from Pakshi in the size that the screen needs.

- `image`: `focus` can be left out for a picture that doesn't come from Pakshi.
- `style?: CSSProperties`
- `sizes?: string`
- `priority?: boolean`
- `className?: string`

### `<RichText>`

Shows formatted text. If the field has `blocks`, say how each one looks.

- `value`
- `className?: string`
- `blocks`

### `seoHead(entry.seo)`

The title, description, share picture and address that search engines and social media read. The page
of an entry has them by itself. This is for an entry at another address than its own:
`head: ({ loaderData }) => seoHead(loaderData?.seo)`.

### `<SignIn />`

Pakshi's sign-in page, for a page of your own. Give the path of yours in
`pages: { signIn: "/welcome" }`, and your colours and fonts in `pages.look`. When they have signed
in, visitors go to the path in `?returnTo=` of your page, or else back to where they were before, or
else to `pages.afterSignIn`.

- `className?: string`: For the frame around it. The page inside has the colours and fonts of `pages.look`.

### `<Account />`

The visitor's details, payments and subscriptions, for a page of your own. Give the path of yours
in `pages: { account: "/you" }`, and your colours and fonts in `pages.look`. Visitors who aren't signed in do that first.

- `className?: string`: For the frame around it. The page inside has the colours and fonts of `pages.look`.

### `<Checkout />`

Pakshi's page for the address and the delivery of an order, for a page of your own. Give the path
of yours in `pages: { checkout: "/checkout" }`. `site.shop.checkout` then leads there. The payment
follows in the same place, unless it has a page of your own too.

- `className?: string`: For the frame around it. The page inside has the colours and fonts of `pages.look`.

### `<Payment />`

Pakshi's payment page, for a page of your own. Give the path of yours in
`pages: { payment: "/pay" }`, and your colours and fonts in `pages.look`. The `url` of a payment then leads there, and visitors go on to the
page that the payment names when they have paid.

- `className?: string`: For the frame around it. The page inside has the colours and fonts of `pages.look`.

## `pakshi/testing`

[Read the guide](./testing.md)

### `startTestSite(site)`

Starts the real site with an empty database, simulated payments and an email inbox.

### The test site

- `visitor(person?, options?)`: Someone on the website. With an email, they are signed in. `headers` come with everything that
  they ask for, as in `{ headers: { "cf-ipcountry": "IN" } }` for somebody in India.
  - `headers?: { [name: string]: string }`
- `publish(collection, changes, options)`: Changes an entry with this ID and publishes it, for example in another language.
  - `id: string`
  - `language?`
- `publish(collection, values, options)`: Publishes an entry as a member of staff would. That of a `single()` replaces the one before.
  Write formatted text as a string with an empty line between paragraphs, or as a list of strings
  and blocks: `["Rain is coming.", { type: "quote", words: "At last!" }]`.
- `submit(form, values)`: Sends a form as a visitor would. If something is wrong with it, it throws a `Refusal` whose
  `fields` say what the visitor sees.
- `webhook(name, body, options?)`: Sends a message to a webhook as the other service would, signed with the site's secret. It returns
  when the handler has run. Pass the same `id` for a message that comes twice.
  - `id?: string`
  - `headers?: { [name: string]: string }`
- `press(collection, action, recordId, input?)`: Presses a button in Studio, and returns what it says.
- `report(name)`: The rows of a report, as staff see them.
- `tile(name)`: What staff read in a tile, as a number or an amount.
- `emails()`: Everything the site sent, oldest first.
- `shop`: What staff do with the shop.
- `pay(url, outcome?)`: What the buyer does on the payment page, at the `url` of a payment or where an action leads with
  `go`. It returns when the handlers have run. With the `url`
  of `site.shop.checkout` they first give an address in the first country of the shop, and take
  the cheapest delivery.
- `refund(paymentId)`: Gives all of a payment back, as `site.payments.refund(id)` does.
- `declineRenewals()`: The simulated bank refuses renewals from now on.
- `advance(time)`: Moves the clock, and runs the jobs, renewals and publications that fall due on the way.
- `stop()`

### A visitor

- `accountId: string | null`: `null` for someone who isn't signed in.
- `run(code)`: Runs your server code as this visitor.
- `fetch(path, init?)`

### `local.shop`

- `addProduct(product)`: Publishes a product as a member of staff would, in the first language of the site.
  - `title: string`
  - `variants`
    - `options?: { [name: string]: string }`: Such as { Size: "S" }. Leave it out for a product that comes in one kind.
    - `price: Money`
    - `was?: Money`: The price before a sale.
    - `stock?: number`: How many there are. Without it, this never runs out.
    - `image?: File`: The picture of just this one.
  - `images?: File[]`
  - `categories?: string[]`: Pakshi makes the ones that aren't there yet.
- `setPrice(variantId, price)`
- `setStock(variantId, stock)`
- `addDelivery(delivery)`: A way of delivery to all countries of the shop, or to some.
  - `name: string`
  - `price: Money`
  - `freeFrom?: Money`: Free if the things cost this much.
  - `countries?: string[]`
  - `collects?: boolean`: The buyer comes for it.
- `addCode(code)`
  - `code: string`
  - `least?: Money`: What the things have to cost.
  - `from?: Date`
  - `until?: Date`
  - `most?: number`: How many orders can use it.
  - `percent: number`
  - `amount: Money`
- `send(orderId, options?)`: The buyer gets the email that their order was sent.
  - `trackingUrl?: string`
- `takeBack(orderId, things)`: Some things of an order come back into the stock, by the ID of their variant. The buyer gets back what they paid for them.
- `cancel(orderId)`: Cancels the order and gives everything back.

## `@pakshi/module`

[Read the guide](./extensions.md)

### `defineExtension(options)`

A feature that other sites can add. `own` is the same client that a site has, but it only sees the
extension's own `data`. What `setup` returns becomes `site.extensions.<name>`.

### `own` in `setup`, beside what `site` has

- `name: string`
- `timeZone: string`
- `languages: [string]`
- `data`
- `events`
- `email`
  - `from: string`
- `accounts`
  - `join: "anyone"`
- `payments`
  - `currencies`
- `system`: For handlers and jobs, where there is no visitor.
  - `accounts`: Without `add`, because only the site knows which fields its accounts must have.

### `defineEmailProvider(provider)`

Sends the emails of a site through another service than Cloudflare.

### An email provider

- `secrets: Secret[]`: Names of the keys that it needs, such as "RESEND_KEY". `pakshi secret set` stores their values.
- `send`: Returns nothing once your service has the email. If it throws, Pakshi tries again for some hours.

### `definePaymentProvider(provider)`

Lets a site collect money with another company than Stripe, Razorpay and mIPS.

- `id: Id`

### A payment provider

What Pakshi has to know about a company that collects money. The functions only say what the company
says. Pakshi keeps the books, and decides when to ask again.

- `id: string`: Permanent, in small letters and digits, such as "kitepay". The books say with it who has the money.
- `title: string`: What staff read, such as "Kitepay".
- `currencies`
- `secrets`: The keys that the owner sets, with a sentence for them on where to find each. The names begin with
  the `id` in capital letters, as in `{ KITEPAY_KEY: "In Kitepay, open Settings, then Keys." }`.
- `account`: The secret that says whose account it is. It stays the same when the owner gets a new key.
- `testKeys?`: How a key for trials begins, as in `{ secret: "KITEPAY_KEY", begins: "test_" }`. Staff see which payments were made with one.
  - `secret`
  - `begins: string`
- `least?`: The least that your company takes, in smallest units, as in `{ MUR: 100 }`.
- `check`: Refuses if the keys don't work. Staff read the reason. Pakshi also asks it when something else throws.
- `open`: Makes the page where the buyer pays. Pakshi asks again with the same `id`, and then it has to be the same payment.
- `look`: How the checkout stands now, or `null` if your company has none with this `id`.
- `close?`: Closes the page, so that nobody can pay there any more. Pakshi looks afterwards. Without it, Pakshi watches for five days whether money still comes.
- `renewals?`
- `refunds?`
- `notices?`
- `takenBack?`: All that went back for a payment, by its `reference`: refunds that somebody made at your company, and disputes.
- `history?`: What happened since a time. Pakshi compares it with its books once a night, because a notice can get lost and a database can be put back from a backup.

### `renewals`

Without it, the buyer gets a link for each renewal and pays it themselves.

- `charge`: Charges a saved card without the buyer. Refuse only if your company surely did nothing.
- `look`: How the charge with this `id` stands now, or `null` if your company has none.
- `forget?`: Forgets a card, once nothing renews with it.
- `most?`: The most that works without the buyer, in smallest units. Above it, they get a link. Zero for a currency in which it never works.
- `savesForNothing?: boolean`: Whether `open` can save a card with an amount of zero, for a trial or for another card.
- `takesHours?: number`: Hours from a charge to the money, if a bank has to warn the buyer first. Pakshi then asks that much earlier.

### `refunds`

Without it, staff give money back at your company, and Studio tells them when.

- `make`: Gives back all or a part of a payment. Refuse only if your company surely did nothing.
- `look`: How the refund with this `id` stands now, or `null` if your company has none.

### `notices`

Without it, Pakshi looks when the buyer comes back, and then by the clock.

- `read`: Says what a message is about, and whether your company sent it. `body` is as it came. Pakshi then
  asks `look`, so the message proves nothing else. `null` if it is about nothing of Pakshi's. If it
  throws, Pakshi reads the message again later.
- `thanks?: string`: What your company wants to read as an answer, such as "success".

### What `open`, `look` and `close` get

One payment that a buyer makes themselves, on a page.

- `id: string`: Pakshi's name for this payment, a UUID. Opening it again with the same name must never make a
  second payment that somebody can pay.
- `amount`
  - `minorUnits: number`
  - `currency: string`
- `lines`: Everything in it, which adds up to `amount`. A discount is below zero.
  - `title: string`
  - `amount`
    - `minorUnits: number`
    - `currency: string`
- `buyer`
  - `email: string | null`
  - `name: string | null`
- `returnUrl: string`: Pakshi's own page, where the buyer comes back, paid or not.
- `noticesUrl: string`: Where the provider sends its notices, if it wants to hear that with each payment.
- `expiresAt: Date`
- `language: string`: Such as "en-GB".
- `agreement`: Keeps the way of paying for later charges. Amount zero with an agreement only asks for that.
  - `every: "week" | "month" | "quarter" | "year"`
  - `amount`: What each later charge will be. A bank may want approval for anything above `most`.
    - `minorUnits: number`
    - `currency: string`
  - `most`
    - `minorUnits: number`
    - `currency: string`
  - `description: string`: What the bank tells the buyer that it is for.
- `reference: string | null`: The provider's own ID, as `open` said it. `null` before that and if its answer was lost.

### What `renewals` get

A charge without the buyer.

- `id: string`: Like `Checkout.id`: asking again with the same name never charges twice.
- `amount`
  - `minorUnits: number`
  - `currency: string`
- `description: string`
- `method`
  - `reference: string`
  - `label: string`: For the buyer, such as "Visa 4242" or "UPI".
- `buyer`
  - `email: string | null`
  - `name: string | null`
- `noticesUrl: string`: As in `Checkout`.

### What `refunds` get

- `id: string`: Like `Checkout.id`: asking again with the same name never gives back twice.
- `payment: string`: The `reference` of the paid checkout or charge.
- `amount`
  - `minorUnits: number`
  - `currency: string`

### What `open` answers

Where the buyer pays.

- `url: string`: The page of your company. It begins with "https://".
- `inFrame?: boolean`: Shows that page inside Pakshi's page, for a company that wants it that way.
- `reference?: string | null | undefined`: Your company's ID for the checkout, if you need it to look again. It comes back as `checkout.reference`.

### What `notices.read` answers

What a notice is about. It is only a reason to look, so it never says what happened.

- `id: string`
- `reference: string`
- `forged: true`

### One item of `takenBack`

Money that went back to the buyer. A dispute stays in the list after the bank has decided.

- `id: string`: `Refund.id` if Pakshi asked for it, and otherwise the provider's own ID.
- `amount`
  - `minorUnits: number`
  - `currency: string`
- `why: "refund" | "dispute"`
- `at: Date`
- `decided: "won" | "lost" | null`: How a dispute ended: "won" if the site's owner has the money again. `null` before that.

### What `history` answers

What was paid, and what went back, since a time.

- `paid`: Checkouts and charges with an `id` of Pakshi's that somebody paid, or whose money is on its way.
  - `id: string`
  - `reference?: string | null | undefined`: For a checkout, what `open` answered as `reference`.
  - `amount`
    - `minorUnits: number`
    - `currency: string`
  - `email?: string | null | undefined`: Who paid, if your company knows.
  - `payment?: string | null | undefined`: What `look` says as `reference` once it is paid. With it, staff aren't asked to give money back
    that went back already.
- `takenBack: string[]`: The `reference` of each payment of which something went back, also in a dispute.

### `testPaymentProvider(provider, options)` from `@pakshi/module/testing`

Tests a payment provider with Vitest against a company that you pretend: the same cases that
Pakshi's own providers pass, as far as they fit. They cover a payment that is opened twice, an
answer that never arrives, a company that answers with an error, a buyer who pays while the page
closes, money that is on its way, a refund that is listed, a forged notice and a wrong key.

### Its options

- `company: () => PretendCompany`: A new one for each test.
- `secrets: { [name: string]: string }`: The keys that it accepts. A test also tries others.
- `amounts: [Example, ...Example[]]`: What somebody owes in smallest units, and what your company wants to read for it: 1999 can be "19.99".

### The company that you pretend

A payment company for a test. It answers as its documentation says, and remembers what it did.

- `answer`: Gets every request of the provider.
- `pay: (checkout: string) => boolean`: A buyer pays on the company's page. `false` if nobody can any more.
- `payLater?: (checkout: string) => boolean`: A buyer pays, and the money is still on its way. For a company where that can happen.
- `decline?: (checkout: string) => boolean`: The bank refuses the buyer's card. For a company that says so.
- `payments: (id: string) => number`: How many payments there are for the `id` of a checkout or a charge, paid or not.
- `amountOf: (checkout: string) => string`: The amount in the request for a checkout, as it was written there.
- `notice?`: The message that it sends when somebody has paid. For a provider with `notices`.
- `refunds?: unknown[]`: All that it has given back. For a provider with `refunds`.
