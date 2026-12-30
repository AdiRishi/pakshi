# Site data

- [Preparing a definition](src/schema/prepare.ts) only adds storage. Retire fields through [cleanup](src/schema/drop-unused.ts) after every stored release has stopped using them and the preparation window has passed. Check [nested fields and saved copies](tests/integration/retired-fields.test.ts) as well as live rows.
- Enforce [capacity](src/capacity/guards.ts) on the net change of the whole batch for each place and interval. Two full classes can swap bookings. Lowering a limit must still allow a reduction in occupancy.
- A payment hold occupies a place but isn't a visible booking. [Check availability and record visibility](tests/integration/capacity.test.ts) before payment, after settlement and on expiry.
- A field can change from shared to translated between versions, or vice versa. When restoring one language, [preserve shared values and other translations](tests/integration/restoring-language.test.ts) according to the current definition.
