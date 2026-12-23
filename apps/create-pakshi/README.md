# Update the starter

Edit [Weekend Walks](../../examples/weekend-walks). The generator packages the example with the installed dependency versions, the local Pakshi CLI, and the [site instructions](starter/AGENTS.md). Run `pnpm --filter create-pakshi build` to refresh the packaged starter.

The example started with the official TanStack Start generator. To compare it with the original, run this command in a temporary directory.

```sh
pnpm dlx @tanstack/cli@0.73.4 create weekend-walks --blank -y --no-install --no-git
```
