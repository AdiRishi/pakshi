# Working on Leela and Tomasz's wedding

For a populated guest list, follow the [local walkthrough](README.md). For Pakshi APIs, use the installed guides in `node_modules/pakshi/dist/docs/` in this workspace or `node_modules/pakshi/docs/` in a packaged install.

- **Invitations and photos.** Resolve the token with `findHousehold` in `src/invitation.ts` before reading guests or photos with `site.system`. Anyone with a valid link can see the shared album. Only that household can change its answers.
- **RSVPs.** Keep the whole household in one batch. Use the guest IDs, ages and invited events on file to decide which answers count. Change limits in `src/wedding.ts` and capacity rules in `src/site.ts`.
- **Languages.** Edit the English and Polish form and email text in `src/words.ts`. The event descriptions and travel notes live in `texts/`.

Run `pnpm check` here. For RSVP changes, repeat the walkthrough and verify the child's meal and both bus seats survive the adult's change.
