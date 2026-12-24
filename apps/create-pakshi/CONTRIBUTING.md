# Update the starter

Edit the [framing workshop](../../examples/starter), [Weekend Walks](../../examples/weekend-walks), or [Good Nick](../../examples/repair-shop). Run `pnpm preview:local` to create the framing workshop. Use `--example weekend-walks` or `--example repair-shop` for the other sites. The generator copies each example’s `project-guide.md` into `AGENTS.md`.

Weekend Walks started with the official TanStack Start generator. To compare it with the original, run this command in a temporary directory.

```sh
pnpm dlx @tanstack/cli@0.73.4 create weekend-walks --blank -y --no-install --no-git
```
