# Local development and existing apps

- Keep [site file patterns](src/site-files.ts) shared between Vite, Vitest and the CLI. Vite uses eager imports. An existing app can use a different bundler, so [its generated wrapper](src/register.ts) needs explicit imports.
- An existing app can already have browser code under `src/handlers`. [Resolve imports to the actual site file](src/existing-app/find-files.ts) before registering a handler. [Check aliases, nested handlers and unrelated files](../../apps/cli/tests/integration/existing-app.test.ts).
- Scope the [Runtime binding](src/vite.ts) to the project root. Two Vite projects can run in one process.
- For an existing app, start the local Runtime when Vite calls `listen()`. [A build can create a Vite server](../../tooling/e2e/tests/integration/node/app-with-hono.test.ts) that never listens.
