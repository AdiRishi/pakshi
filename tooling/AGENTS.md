# Build and test tooling

- Keep test selection in [the test task's cache key](testing/src/test.ts). Passing filters after `--` directly to Turbo also invalidates every compile dependency. [Consume the selection](testing/src/test-args.ts) before starting child processes so a site's own tests don't inherit the outer filter.
- [Node tests](e2e/vitest.node.config.ts) run browsers, the CLI and Vite servers. Keep their paths out of [the Worker suite](e2e/vite.config.ts), including temporary sites with tests of their own.
- When a journey reads a new example directory, include it in [the end-to-end task inputs](e2e/turbo.json). A change to a fixture must invalidate a cached result.
- Turbo can restore output over an older `dist`. Verify [published files](packaging/src/build-package.ts) with [a packed copy outside the workspace](packaging/src/packed-copy.ts). Check that retired files stay out and literal route names such as `robots[.]txt.ts` survive packing.
