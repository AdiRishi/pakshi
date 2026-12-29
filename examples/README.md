# Try a Pakshi site

Run `pnpm install` once at the repository root with the [project's Node version](../.node-version). Pick a site and run its command there.

| Site                                          | Command                       | What to try                                                                                    |
| --------------------------------------------- | ----------------------------- | ---------------------------------------------------------------------------------------------- |
| [Starter](starter/src/site.ts)                | `pnpm example starter`        | Publish a new headline in Studio and reload the home page.                                     |
| [Scree](film-festival/README.md)              | `pnpm example film-festival`  | Share a link to Saturday's captioned screenings and print the programme.                       |
| [Slake](pottery/README.md)                    | `pnpm example pottery`        | Buy two pots, send them separately and find both tracking numbers on the order.                |
| [Field station](field-station/README.md)      | `pnpm example field-station`  | Reserve bunks for two nights. Cancel the stay and check both nights again.                     |
| [Asha's Music Room](singing-school/README.md) | `pnpm example singing-school` | Book a class, take attendance as a tutor and check what the family sees.                       |
| [Tamar Valley Food Bank](food-bank/README.md) | `pnpm example food-bank`      | Reserve a shift. Pack Sam's parcel and see the last tins disappear from the public stock list. |
| [La Vigie](newspaper/README.md)               | `pnpm example newspaper`      | Publish a port alert in French and English. Follow each link to the right edition.             |
| [Leela and Tomasz](wedding/README.md)         | `pnpm example wedding`        | Use a household's private invitation to change one dinner and keep the child's meal.           |

The terminal prints the visitor and Studio addresses, steps to try and any test email. Studio opens as the owner. Use the staff invitations to try other roles. Use a separate browser profile or private window for each staff member.

Payments are simulated. You need no external accounts or API keys. Press Enter to show the steps again. Ctrl+C stops the site and deletes the temporary copy. Run the same command to start fresh. To change the code, edit the example in this repository and restart the demo.

## Find a working example

| Task                                  | Code to read                                                                                                    | What the test protects                                                                           |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Display a field edited in Studio      | [Home page](starter/src/routes/index.tsx)                                                                       | [Visitors see the published headline](starter/tests/site.test.ts)                                |
| Save several guests' answers together | [Invitation](wedding/src/invitation.ts)                                                                         | [Two households compete for the last bus seat](wedding/tests/answers.test.ts)                    |
| Publish in two languages              | [Story queries](newspaper/src/pages.ts)                                                                         | [Language fallback and translated addresses](newspaper/tests/newspaper.test.ts)                  |
| Take payments without a shop          | [Class timetable](singing-school/src/timetable.ts)                                                              | [One booking wins the last place](singing-school/tests/visits.test.ts)                           |
| Restrict recorded lessons             | [Course access](singing-school/src/courses.ts)                                                                  | [Purchased courses remain available after membership ends](singing-school/tests/courses.test.ts) |
| Give staff a custom Studio page       | [Register](singing-school/src/studio/today.tsx) and [staff operations](singing-school/src/handlers/register.ts) | [Attendance changes reach only the right family](singing-school/tests/register.test.ts)          |
| Reuse booking rules across sites      | [Booking package](booking/README.md) and [volunteer shifts](food-bank/src/functions/work.ts)                    | [A shift has limited places](food-bank/tests/shifts.test.ts)                                     |
| Deduct stock when packing a parcel    | [Warehouse](food-bank/src/server/parcels.ts)                                                                    | [Two volunteers cannot pack the same box](food-bank/tests/parcels.test.ts)                       |

## Contribute an example

Keep the starter small enough to read in one sitting. Give each other site a distinct business, a design that fits it and a task someone can finish in a few minutes. Include realistic work in progress. Let people see the result as a customer or staff member. Explain the decisions in the site's README and link to the useful files here.

Use public Pakshi packages in the site. Keep setup in `demo/seed.mjs` and use local imports and staff actions. Add the site to the [example command](../tooling/examples/run.ts). Run it twice to check that a fresh start restores the original data.

CI builds and typechecks the sites and runs their business tests. Add one [browser journey](../tooling/e2e/tests/integration/node/installed.test.ts) that installs the packaged SDK outside the workspace and checks the outcome. Keep detailed failure and recovery cases in the relevant site or module tests.

Run the installed package checks from the repository root.

```sh
pnpm test --filter=@repo/e2e -- tests/integration/node/installed.test.ts
```

These checks use local Workers. They do not exercise live payment providers or a Cloudflare deployment.
