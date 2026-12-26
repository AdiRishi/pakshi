# Pakshi

Pakshi is a TypeScript framework for websites on Cloudflare Workers. You give a coding agent a brief, and it builds the site. The owner's staff then run it in Studio.

[The guides](docs/index.mdx) are for whoever builds a site. This page is for whoever works on Pakshi itself.

To see a site and its Studio, start an example. The command prints both addresses:

```sh
pnpm install
pnpm compile
cd examples/singing-school
pnpm dev
```

## How a site runs

A site is two Workers. The **site's Worker** has the pages and the owner's own code. The **Runtime** has everything that Pakshi does. It is the same program for every site, and it reads the site's definition from its database.

```text
visitor ─> site's Worker ─> Runtime Worker ─> site's object ─> R2, Vectorize, Workers AI, Browser Run
                ^                                  │
                └──────────── handlers ────────────┘
staff ─> Studio ─> Runtime Worker ─> site's object
```

An app that was there before Pakshi keeps its own Worker. It puts its handlers into `withPakshi`, which `src/pakshi.gen.ts` exports, and Pakshi answers only what is below `/pakshi/`. `joinSite` in `packages/pakshi/src/worker` is what both kinds of site share. `createSiteWorker` adds what only a site of Pakshi's own has, and `joinApp` what an app needs. If the Runtime is down, only the parts of an app that use `site` fail. `tooling/e2e/app` is such an app.

The **site's object** is one Durable Object, `SiteObject`. The site's database is the SQLite inside it, and Pakshi's logic runs beside that database. The Runtime Worker only passes requests on. Nothing else can open the database, not even Cloudflare's API with the owner's token. A command that needs records asks the Runtime for them, with a key for that.

An object is one program in one place, and it does one thing at a time. So long work is cut into pieces, a transaction can't wait for anything, and the object is made near most of the site's visitors. `apps/runtime/src/shell.ts` holds one or two versions of the Runtime, and a row in the database says which one visitors get.

The object also does the site's jobs: emails, handlers, schedules and publishing. They are rows in the table `pakshi_jobs`. Cloudflare wakes the object with an alarm when the next one is due, so nothing runs for a site that has nothing to do. `apps/runtime/src/background.ts` starts them, ten at a time, and codes for signing in have places of their own. A job that runs is believed for a minute at a time. If its object ends, it comes due again by itself, so a job can run twice.

## Where things are

| Workspace                   | What it is for                                                                                                                 |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `packages/pakshi`           | What a site imports: `defineSite`, the client for its data, components for React, and helpers for its tests.                   |
| `packages/module`           | What all modules import: the services and the calls of the Runtime, and the builders of fields and collections.                |
| `packages/pakshi-module`    | The npm package `@pakshi/module`, for the authors of extensions, email providers and payment providers.                        |
| `packages/definition`       | A site's definition as data, the checks for it, and everything else that the site, the Runtime and the commands must agree on. |
| `packages/kernel`           | What only the Runtime needs to run modules: jobs and schedules, releases, and what staff should notice.                        |
| `packages/addresses`        | What an address needs in each country, in what order, and how the post writes it. The data is Google's, under CC BY 4.0.       |
| `packages/formatted-text`   | Turns HTML and Markdown into formatted text, for a site that calls `html()` or `markdown()` and for `pakshi import`.           |
| `packages/fields`           | What the value of a field may be and how it is stored, for collections, accounts and products.                                 |
| `packages/pages`            | What the pages that Pakshi serves itself have in common, such as sign-in and payment: HTML, forms and colours.                 |
| `packages/staff-client`     | Asks the Runtime for what staff can do, with the types of every module's calls.                                                |
| `packages/ui`               | The components that Studio is built with, on ui-sdk.                                                                           |
| `packages/deploy`           | Puts a build into a Cloudflare account, and backs up, restores and deletes what is there.                                      |
| `packages/runtime-bundle`   | The built Runtime with Studio's files, for whoever deploys them or runs them on a computer.                                    |
| `packages/local`            | Runs a site with its Runtime on a developer's computer, for `vite dev`, `vite build` and tests.                                |
| `modules/data`              | Content, singles, records and forms: everything in `data` of a site.                                                           |
| `modules/files`             | Photos and documents that staff and visitors upload.                                                                           |
| `modules/email`             | Emails from the site to visitors and staff.                                                                                    |
| `modules/accounts`          | The people whom a site knows, their accounts, and the pages where they sign in.                                                |
| `modules/access`            | What each account may open, and why.                                                                                           |
| `modules/payments`          | Collects money: single sales, bills, memberships that renew, and refunds.                                                      |
| `modules/stripe`            | Collects money for `modules/payments` with Stripe.                                                                             |
| `modules/razorpay`          | Collects money for `modules/payments` with Razorpay.                                                                           |
| `modules/mips`              | Collects money for `modules/payments` with mIPS.                                                                               |
| `modules/invoices`          | Makes invoices and credit notes with consecutive numbers, for the shop and for payments.                                       |
| `modules/shop`              | Sells goods with stock, delivery and discount codes, and keeps the orders.                                                     |
| `modules/search`            | Finds what staff have published, by its meaning and by its words.                                                              |
| `modules/transcripts`       | Writes down what is said in a recording that staff uploaded.                                                                   |
| `modules/staff`             | The people who work in Studio: how they sign in, their roles and their settings.                                               |
| `apps/runtime`              | The Runtime Worker: joins the modules, answers requests and does the jobs.                                                     |
| `apps/studio`               | Studio, where the owner's staff run the site. The Runtime Worker serves its files.                                             |
| `apps/cli`                  | The `pakshi` command: runs a Pakshi site on your computer and puts it into its owner's Cloudflare account.                     |
| `apps/create-pakshi`        | Makes a new website that runs on Pakshi.                                                                                       |
| `apps/docs`                 | The website with the guides from `docs`.                                                                                       |
| `cloud/site`                | Where people sign in, make projects and look after them on Pakshi Cloud. It is a Pakshi site.                                  |
| `cloud/edge`                | The Worker between visitors and projects, and between the two Workers of a project.                                            |
| `cloud/projects`            | Brings a project in Cloudflare to what is wanted, and stores its builds and source.                                            |
| `cloud/contract`            | What the `pakshi` command asks the Cloud site, and the rule for project names.                                                 |
| `cloud/infra`               | The Alchemy stack: namespaces, edge, KV, bucket and routes.                                                                    |
| `cloud/proof`               | A site and scripts that prove an installation of Pakshi Cloud on a real account.                                               |
| `examples/starter`          | The site that `npm create pakshi` makes.                                                                                       |
| `examples/food-bank`        | A food bank's website, and the back office for its staff and volunteers.                                                       |
| `examples/newspaper`        | A newspaper in French and English, with an archive that was imported.                                                          |
| `examples/singing-school`   | A singing school with courses, bookings and memberships in two currencies.                                                     |
| `examples/wedding`          | A wedding in two languages, where each household answers through its own link.                                                 |
| `tooling/e2e`               | Tests that run whole sites, in a browser and from Node.                                                                        |
| `tooling/testing`           | What the tests of several workspaces share: a Runtime with chosen modules, a clock and a pretend Cloudflare.                   |
| `tooling/packaging`         | Builds the packages for npm, and updates the copy of Effect in `.repos`.                                                       |
| `tooling/typescript-config` | The TypeScript settings that all workspaces extend.                                                                            |

[Payments](modules/payments/README.md), [the shop](modules/shop/README.md), [the components](packages/ui/README.md), each payment provider and [Pakshi Cloud](cloud/README.md) have a README about how they work.

### Which one may use which

- In the Runtime, dependencies go one way: `packages/definition` <- `packages/module` <- `packages/kernel` and `modules/*` <- `apps/runtime`. Tags in `turbo.json` check it, and a lint rule keeps modules off the kernel. A module may use another one.
- A module asks another one with `ask(contract, "name", input)`, and it tells of something with a hook in its contract, which others answer in `answers` of `defineModule`. Both run in the transaction of whoever begins. An operation with `who: { modules: true }` is for other modules only. `asking.test.ts` and `hooks.test.ts` in `tooling/testing` are whole examples. The modules that haven't moved yet still use services, which `apps/runtime` provides.
- A module imports `@repo/module/runtime` for services, `/contract` for its calls and `/site` for fields and collections. `/host` is for whoever runs modules.
- `packages/pakshi` and `packages/staff-client` know the calls of the modules only by their types, so neither a site nor Studio loads the Runtime's code.
- `packages/formatted-text` has two parsers in it, so only `packages/pakshi` and `apps/cli` use it. The Runtime never does.
- `packages/deploy` depends only on `packages/definition`, and `cloud/*` uses it too.
- `packages/ui` depends only on `packages/definition` and `packages/addresses`. It is the only one that imports ui-sdk.
- What a command, Pakshi Cloud or a test asks a Runtime at its own address is one contract, `@repo/definition/deployment-api`. `apps/runtime` answers it. `packages/local` knows it only by its types, because `pakshi/testing` uses that client.

### Inside a module

| Path in `src`     | What is there                                                                                                           |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `contract/`       | What the module does: one `operation` for each thing that can be asked, joined by `contract`. Exported as `./contract`. |
| `module.ts`       | `defineModule` joins the parts: a handler for each operation, migrations and jobs.                                      |
| `runtime.ts`      | What `apps/runtime` needs to run the module. Exported as `./runtime`.                                                   |
| `index.ts`        | What other modules use, if they use any of it. Exported as `.`.                                                         |
| The other folders | One for each thing that the module does, such as `refunding/`.                                                          |

An operation says what goes in and out, who may ask for it, whether it only reads and whether it has to wait for something other than the database. One that changes something also names its `thing`. The module has a reader for each kind of thing in `things`, and the activity log writes who changed it, with what was there before and after. An operation on one thing can say `many`, and Studio then does it to all that somebody chose in a list. The list has to be in `chooses` of its module, which gives its question as SQL. That is also what a view of the team is checked with. A module also says what waits for staff in `waits` and what they can look for in `finds`, for the numbers in Studio's menu and its one search. The Runtime's list in `apps/runtime/src/modules.ts` names each module once, and so does the list of types in `packages/staff-client/src/contracts.ts`. `modules/access` and `modules/transcripts` have this form. The other modules still describe their calls with `Rpc` from `@repo/module/contract`, until each one moves.

Stripe, Razorpay and mIPS answer no calls, so they export only `.`. They implement `@repo/payments/provider`.

## How a module says something

A module never has a sentence in its code. It names one, and the sentence is written where somebody reads it, in their language and with what the site changed.

- `src/texts/` has what visitors can read, with a file for each of the five languages. `src/texts/staff/` has what only staff read, in English and French. The types refuse a missing sentence, a wrong name and a `{value}` that isn't filled in.
- `forVisitors.in(reader)` gives `say`, for a page or an email: `say("pay", { amount: { minorUnits, currency } })`. Amounts, days, numbers and lists are values too, and each reader gets them as their language writes them.
- `forStaff.said("gone")` only names a sentence, for a refusal, a note or an alert. `write(said, reader)` makes text of it. What goes into the database is what `said` gives, so it can still be read in another language.
- An email is described once with `defineEmail`, in the module that sends it: the text in each place, what staff call its values, and what stands below. `Email.tell(orderSent, facts, { to, reader })` sends it. The module lists it in `emails`, so that it stands in Studio and at `/pakshi/emails`. Staff can change the sentences, so an amount, a link or an address belongs into `parts`.
- A text that counts takes `{count}` and has a sentence for each kind of number, as in `{ one: "One left.", other: "{count} left." }`.
- `Refusal.message` is in English and for whoever writes the site's code. `Refusal.says` is for people.
- An operation for staff that changes something, or has `log: "download"`, has a sentence for the activity log, `did.<operation>`, such as `"did.shop.mark_sent": "Sent order {thing}"`. The Runtime doesn't start without it. One with `reads: true` changes nothing, so it leaves no line.

`packages/definition/src/texts` is all of it. A site changes the sentences for visitors in [its own files](docs/texts.mdx).

## Rules for code

- The Runtime, `packages/deploy`, `apps/cli`, `cloud/projects` and `cloud/contract` are written with Effect. `cloud/edge` is plain Workers code, because every visit goes through it, and it only passes requests and jobs on. Nothing that a site imports has Effect in its types.
- A service of the Runtime has its layer as `static readonly layer`. If the implementation is in another file, because it imports the service, that file exports `<service>ServiceLayer`, such as `emailServiceLayer`. `<module>Layer`, in `module.ts`, joins the parts of a module.
- Pakshi's own code checks data with Effect Schema. Zod is only for Studio, site code and Better Auth, which asks for it.
- Writes that belong together are saved together, in one `batch` or in `Database.transaction`. A transaction runs in one go. What has to be awaited, such as a hash or an answer from a bank, comes before it.
- A failure that a caller can expect is a `Refusal` that says what to do. Anything else is a defect: it goes to the log.
- Only `log` of `@repo/module/runtime` writes to the log. It takes a sentence that stands in the code, and the error. It keeps the kind of the error and its place, and leaves out the message, because that can have a value in it. `note` adds what the request is about, and takes only the names in `Facts`.
- No `any`, and no type assertion without a comment that says why it is safe. Let TypeScript infer.
- A rule lives in one place. Fix the cause and not one caller.
- A comment gives a reason that the code can't show.
- A file is named after what it does. Files that belong together get a folder. Only the entry points of a package re-export.
- Tests are few. Each one protects something that a caller relies on, and goes through a public interface.
- A type that refuses a mistake says what to do. `ERRORS.md` beside the mistakes in `packages/pakshi/tests/types` and `packages/pakshi-module/tests/types` keeps what the compiler prints for each one, and the type check fails when that changes. Write the file again with `node tests/types/check.ts --write` in the package, and read its diff.
- Every text in Studio is in English and French. Everything that visitors read is also in Hindi, Kreol and Arabic. [How a module says something](#how-a-module-says-something) shows where it goes.
- A change in behaviour changes its guide in `docs` too. The checks compile the samples there.
- Nothing is released yet. Change a name everywhere and keep no old one.

## Work on Pakshi

Read [AGENTS.md](AGENTS.md) first. Use the Node version in `.node-version` and the pnpm version in `package.json`. `pnpm lint`, `pnpm typecheck`, `pnpm check:boundaries`, `pnpm check:exports` and `pnpm test` check a change.
