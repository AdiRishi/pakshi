# A module outside the framework

A workshop has one seat. A second reservation must fail, but a retry of the first request must return the original result.

The [site client](src/site.ts) exposes `reserve(reference)`. The [trusted implementation](src/runtime.ts) owns the D1 table and checks capacity in the insert statement. It reads the result in the same batch. The workshop chooses a stable reference for each attempt.

Migration 1 creates the seats table or keeps the one from an earlier installation. The host records its checksum under `reservations`. To change the table, append migration 2. Keep migration 1 unchanged.

## Run the example

In the Pakshi checkout, run the installed-site test.

```sh
pnpm exec turbo run test --filter=@repo/journeys -- modules.spec.ts
```

The test installs the host authoring package in a separate directory, outside the monorepo. The site receives the site client and the name of the module. The trusted code stays on the host. After the test fills the seat, the Runtime rejects a changed migration 1. The test restores the approved code and restarts the site under a different SDK name. The second reservation fails and the first reference still works.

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

This teaching example handles one list of seats. A public booking service also needs a verified caller and a way for staff to release seats.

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
