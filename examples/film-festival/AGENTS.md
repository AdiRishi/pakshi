# Working on Scree

Run `pnpm example film-festival` at the repository root. Follow [Share a programme](README.md#share-a-programme) in a browser with JavaScript disabled.

- Keep every selection in the address. A link must work when someone opens it in a new tab or prints it.
- Put the synopsis and director on the film. Keep the time, hall, captions and cancellation on the screening. Preserve its slug when editing a published screening.
- Check the three hall columns on desktop, the time order on a phone and the landscape print preview. A replacement at the same time must leave the cancelled film visible.

Run `pnpm check` in this folder. If the schedule changes, check the [demo link](demo/seed.mjs) and both the film and screening files in `programme/`.
