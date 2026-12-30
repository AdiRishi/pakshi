# Site SDK

- Keep [`defineSite` inference and runtime checks](src/define-site.ts) aligned. Site authors can run code without type checking. For public types, run `pnpm typecheck --filter=pakshi` from the root. It compiles sites against a packed SDK and checks [diagnostics for invalid examples](tests/types/mistakes/).
- Preserve the [caller's identity](src/calling/calls.ts). `site` acts for a visitor and `site.system` acts for the business. A background handler has no visitor.
- Only [share a read](src/worker/public-reads.ts) when the deployment and question determine the answer. The cache key omits guest identity. [Check two visitors](tests/integration/public-reads.test.ts) and keep responses that set cookies out of the cache.
- The [API reference generator](scripts/write-reference.ts) reads TypeScript declarations and their documentation. For new conditional features, check that [the reference site](scripts/reference-site.ts) enables them and inspect [the packaged output](tests/packaging/reference.test.ts).
