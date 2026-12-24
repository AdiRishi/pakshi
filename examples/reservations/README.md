# A module outside the framework

A workshop has one seat and a waiting list. A second person must wait, and a retry of the first request must return the original answer. When staff release a seat, the next person gets it.

- The [site half](src/site.ts) gives the module its ID and exposes `reserve(reference)`. The workshop chooses a stable reference for each attempt.
- The [Runtime half](src/runtime.ts) uses only `@pakshi/runtime`, Effect and Drizzle. It checks the capacity inside the insert statement, so two people cannot take one seat.
- Staff with `reservations.manage` see a **Seats** page in Studio with a **Release seat** button. The module only describes the page, and Studio draws it. A staff app can call the same operations at `POST /api/reservations/seats.list` and `POST /api/reservations/seats.run.release`. Releasing a seat saves a job in the same batch, and that job offers the seat to the next person.

Migration 1 creates the seats table. The Runtime records its checksum under `reservations`. To change the table, append a second migration and leave the first as it is.

## Run the example

In the Pakshi checkout, run the installed-site test.

```sh
pnpm exec turbo run test --filter=@repo/journeys -- modules.spec.ts
```

The test installs the host authoring package in a separate directory, outside the monorepo. The site receives the site client and the ID of the module. The trusted code stays on the host. After the test fills the seat, the Runtime rejects a changed migration 1. The test restores the approved code and restarts the site under a different SDK name. The second person waits, and the first reference still works. Staff then release the seat and the job gives it to the second person.

## Use the module on another site

Run these commands from the Pakshi checkout.

```sh
pnpm install --frozen-lockfile
pnpm preview:local ../workshop
export PAKSHI_CATALOGUE="$PWD/examples/reservations/modules.json"
cp examples/reservations/src/site.ts ../workshop/src/reservations.ts
cd ../workshop
```

Import `reservations` from `./src/reservations.ts` into `pakshi.config.ts`. Add `places: reservations(1)` alongside Content in `modules`. A server action can now call `await context.site.places.reserve(reference)`. Run `pnpm check`, then `pnpm dev`. Keep the catalogue setting for standalone deployment.

The [catalogue](modules.json) belongs to the operator. Its paths resolve relative to the catalogue file. Review the implementation and pin its exact dependencies before enabling a module. On a private managed host, place the catalogue at `modules.json` in the operator's private state directory and point it at trusted files on that machine.

This teaching example handles one list of seats. A public booking service also needs to check who is asking. The site can pass a verified user ID as the reference, or the module can read the signed-in user from `Caller`.

## Keep a booking open across a release

The [terms workflow](src/workflows/terms.ts) runs in a generated starter without a module catalogue. Copy it to `src/workflows/terms.ts` in the site, run `pnpm build`, then run `pnpm exec pakshi dev --built`. Use the staff URL and header file printed by the CLI.

```sh
curl --header "@$HEADER_FILE" --json '{"name":"terms","key":"bay-1","input":{"bookingId":"bay-1"}}' "${STAFF}workflows"
```

Keep the returned `id` as `RUN`. Stop the server, change `hours` to 24, rebuild, and start the server again without `--fresh`. Use the new staff URL and header file to approve the original booking.

```sh
curl --header "@$HEADER_FILE" --json '{"type":"staff-decision","payload":{"approved":true}}' "${STAFF}workflows/$RUN/signals"
curl --header "@$HEADER_FILE" "${STAFF}workflows/$RUN"
```

Once the status is `complete`, the output shows 48 hours. Repeat with the key and booking ID `bay-2` to see 24 hours. Keep the same key and input to retry an operation. A conflicting decision returns HTTP 409.

The [booking workflow](src/workflows/booking.ts) also reserves a seat through the installed module. For that example, copy `src/site.ts` and `src/workflows/booking.ts` to the same paths in the starter. Configure the catalogue as above and add `places: reservations(2)` to the site's modules. Use `booking` as the workflow name. The reservation step checks capacity when it runs. A staff signal can wake a workflow, but a sensitive operation still needs to check the current record and the caller's authority.
