# Working on La Vigie

For an edition with a draft alert and archives, follow the [local walkthrough](README.md). For Pakshi APIs, use the installed guides in `node_modules/pakshi/dist/docs/` in this workspace or `node_modules/pakshi/docs/` in a packaged install.

- **Stories.** Keep French and English on the same entry in `edition/stories/`. Other entries refer to it by filename. Each translation has its own slug. Check both editions and the language note for a story with no English translation.
- **Front page.** Edit the lead and four supporting stories in `edition/front/front.json`. Change how empty positions fill in `src/stories.ts`. The alert is separate. See `readAlert` in `src/pages.ts`.
- **Archive.** Change `tools/convert-archive.ts` or its sources. Each run replaces `archive/import/`.
- **Tips.** Keep the message, contact and attachments private in `src/site.ts`. Staff email only announces that a tip arrived.

Run `pnpm check` here. After publishing changes, verify the reader sees the right language and linked story on both `/fr` and `/en`.
