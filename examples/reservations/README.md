# A module outside the framework

A workshop has one seat. A second reservation must fail, but a retry of the first request must return the original result.

The [site client](src/site.ts) exposes `reserve(reference)`. The [trusted implementation](src/runtime.ts) owns the D1 table and checks capacity in the insert statement. It reads the result in the same batch. The workshop chooses a stable reference for each attempt.

## Run the example

In the Pakshi checkout, run the installed-site test.

```sh
pnpm exec turbo run test --filter=@repo/journeys -- modules.spec.ts
```

The test installs the host authoring package in a separate directory, outside the monorepo. The site receives the site client and the name of the module. The trusted code stays on the host. The test fills the seat and restarts the site under a different SDK name. The second reservation fails and the first reference still works.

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
