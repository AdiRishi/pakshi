# Update the starter

Edit the [default site](../../examples/starter) and its [agent guide](../../examples/starter/project-guide.md), or [Weekend Walks](../../examples/weekend-walks) and its [agent guide](../../examples/weekend-walks/project-guide.md). Run `pnpm preview:local` or `pnpm preview:local --example weekend-walks` to create an installed copy with the matching guide in `AGENTS.md`.

Weekend Walks started with the official TanStack Start generator. To compare it with the original, run this command in a temporary directory.

```sh
pnpm dlx @tanstack/cli@0.73.4 create weekend-walks --blank -y --no-install --no-git
```
