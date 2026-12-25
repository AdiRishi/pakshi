# Leela and Tomasz get married

A wedding site for guests from three countries, in English and Polish. Each household answers through a link of its own, without a password.

## Run it

```sh
pnpm install && pnpm compile   # once, in the root of the repository
pnpm dev                       # in this folder: prints the addresses of the site and of Studio
```

A new site has no dates and few texts, and its pages answer with an error until it has the dates. Leave `pnpm dev` running, and bring in the first ones:

```sh
pnpm pakshi import settings texts/settings --local --publish
pnpm pakshi import days texts/days --local --publish
pnpm pakshi import notes texts/notes --local --publish
```

After [`pakshi deploy`](../../docs/deploy.mdx), run the same three commands without `--local` for the live site. `pnpm check` runs the tests and checks the types.

## How the couple uses it

1. Under **Households**, add a household, and press **Add the people**. A list that is in a spreadsheet already can come in with [`pakshi import`](../../docs/import.mdx#records-from-a-spreadsheet), as `households.csv` and then `guests.csv`.
2. Read **Front page and invitation**, and publish it in both languages. Then press **Send the invitations**. Every household that has people, an email address and no invitation yet gets one. Press it again after you add more households.
3. Watch **How many come** and **Who hasn't answered**. The reminder goes out by itself, a week before the last day to answer.
4. Make **Tables**, and press **Put them at a table** on each household. You can also choose a table for one guest.
5. On 10 May, the list for the caterer arrives by email. Turn these emails on in Studio first.

Add yourselves as a household. You eat too, so you take two of the 120 places.

## Which parts of Pakshi it shows

| Part                                                                          | Where                              |
| ----------------------------------------------------------------------------- | ---------------------------------- |
| `capacity` with several limits that have names: the barn, the bus, the tables | `src/site.ts`, `src/invitation.ts` |
| `field.privateLink` for people without an account                             | `src/site.ts`, `src/invitation.ts` |
| `site.batch`, so that a household is saved as a whole or not at all           | `src/invitation.ts`                |
| `content()` and `single()` in two languages, with a default for each language | `src/site.ts`                      |
| `pakshi import` for the first texts and dates                                 | `texts/`                           |
| Buttons, reports and jobs                                                     | `src/handlers/`                    |
| Photos from visitors                                                          | `src/photos.ts`                    |
| Tests that start on a chosen day                                              | `tests/`                           |

## What is invented

The people, the places, the menu, Meera's phone number, the charity and the domain of the email address. Before the site goes online, change `email.from` in `src/site.ts` and the dishes in `src/words.ts`. The rest is in Studio.
