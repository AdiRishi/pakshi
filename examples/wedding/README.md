# Leela and Tomasz

The Frasers have booked two seats on the wedding bus. Iona wants to change her dinner. Eilidh still wants the children's meal.

Run this at the repository root after `pnpm install`.

```sh
pnpm example wedding
```

## Change one RSVP

1. Open the Frasers' private link in the terminal. Choose **Change our answers**, switch Iona from **Trout** to **Vegan** and press **Send our answers**.
2. Reload the invitation. Iona gets the pierogi, Eilidh keeps her children's dinner and both still have bus seats.
3. Open the Studio address in the terminal. Under **Reports**, choose **For the caterer: allergies**. Look for **Iona Fraser**, **Rowan**, **Vegan** and **Walnuts** in the same row.

## Invite another household

In Studio, open **Lists**, then **Households**. Choose **Nowakowie**, press **Send them their link** and confirm. The email appears in the terminal. Follow its link to see Anna's invitation in Polish. Choose **In English**. Anna can answer for Saturday and Sunday. Only the Frasers have an invitation to Friday's mehndi.

Press Ctrl+C and run the command again for a fresh guest list and new links.

## Adapt the invitation

- [The seed](demo/seed.mjs) publishes the [weekend plan](texts/days) and [travel notes](texts/notes). It gives guests four weeks to reply each time you run the demo.
- [The site definition](src/site.ts) gives each household one private link. Each guest has a separate record so the barn, bus and table limits count people.
- [The invitation](src/invitation.ts) looks up the household by its link and saves everyone's answers together. If someone else edits the invitation or a guest, reload and check the new answers before trying again. [The plan](src/plan.ts) filters events by invitation or by public visibility.
- [Studio actions](src/handlers/invitations.ts) send invitations and seat guests. [Reports](src/handlers/lists.ts) use the same guest records to count meals and flag allergies.

Run `pnpm --filter @example/wedding check` at the repository root to build, run the tests and check types. [RSVP tests](tests/answers.test.ts) cover competing requests for the last bus seat. Separate tests cover [reminders](tests/staff.test.ts), [the reply deadline](tests/deadline.test.ts) and [photo access](tests/photos.test.ts).
