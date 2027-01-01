# Working on Pakshi

Pakshi is a TypeScript framework for building websites on Cloudflare Workers. A coding agent builds the site from the owner's brief. Staff run it in Studio.

Read nested `AGENTS.md` files along the path you edit. Treat the [generator template](apps/create-pakshi/template/AGENTS.md) as content for new sites. Its instructions apply in the generated site.

- For Effect code, read [the vendored guide](.repos/effect/LLMS.md) and check the matching source in `.repos/effect/`. Keep that tree read-only.
- Leave released [migrations](packages/module/src/database/migrations.ts) intact. Existing sites verify their checksums on upgrade. Check [what backups include](packages/module/src/backup.ts) when adding tables.
- When changing the protocol for sites, CLI commands or added modules, run `pnpm test:files promise.test.ts` from the root to check compatibility across packages.
- Use [the root test commands](CONTRIBUTING.md#choose-tests) for focused runs. Turbo's `--only` can test a stale build.
- For changes that ship to site builders, [add a changeset](CONTRIBUTING.md#release-an-alpha). Changesets manages the versions.

## Money and numbers

- Use `@repo/definition/numbers` to read, count, round and write amounts and decimals. Name who wrote a text with `source`, and pass the locale of the page that showed the input. Refuse an ambiguous number. Never choose its meaning from a delimiter, a browser header or the digits.
- Keep amounts in minor units, and take the number of decimals from `decimalsOf`. Name the rounding with `timesFactor` or `proportion`, and divide an amount with `partOf` or `shares` so that the parts add up. `timesFactor` gives undefined for a result too large to count. Say so where somebody typed the number, and use `mustFit` only where no input can cause it. Use BigDecimal for sums of decimals in Runtime code, such as usage costs. Keep it and bigint out of SDK values, messages, storage and JSON.
- In Studio, bind an edited price to its market and currency. Never give its units another currency.

## Dates and times

- Use `@repo/definition/time` for calendar math, zone conversion and parsing. Keep ISO days separate from instants. Use `addDays` for calendar days and fixed durations for elapsed time. Use `dayRange` for inclusive dates with an exclusive end instant.
- Read the time once per decision. Use Effect's `Clock.currentTimeMillis` in modules, `useClock().today` or `useNow()` in Studio, and `site.today()`, `site.dayRange()` or `site.now()` in site code. Pass the reference day to live labels. Include the year in saved text.
- Reject skipped times entered by hand. Keep the offset and precision of existing instants. Use Temporal locally and keep dates, strings and epoch milliseconds at SDK, storage and Worker boundaries.
