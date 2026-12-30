# Runtime Worker

- A site request can name a release that differs from the live one. Use [the caller's release](src/calling.ts) for its definition and handlers. [Studio follows the live release](tests/versions/versions.test.ts) while visitors can still reach another version.
- Activation must account for [unfinished jobs](src/pending-work.ts). Check the handler inside a queued site job as well as its payload version. [A release can remove the handler](tests/integration/failed-jobs.test.ts) without changing the outer job schema.
- A lost reply can mean the site's object already performed the write. Reserve the [read flag](src/routes/site.ts) for calls that change nothing. The Runtime can replay them. [The restart tests](tests/cut-off/cut-off.test.ts) cover duplicate bookings and quota charges.
- Keep developer routes and clock controls behind `LOCAL_BUILD`. [Hosted previews](tests/preview/review.test.ts) use the production bundle with simulated services. Check [the build and simulation mode](src/bindings.ts) separately.
