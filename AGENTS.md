# Working on Pakshi

Pakshi is a TypeScript framework for building websites on Cloudflare Workers. A coding agent builds the site from the owner's brief. Staff run it in Studio.

Read nested `AGENTS.md` files along the path you edit. Treat the [generator template](apps/create-pakshi/template/AGENTS.md) as content for new sites. Its instructions apply in the generated site.

- For Effect code, read [the vendored guide](.repos/effect/LLMS.md) and check the matching source in `.repos/effect/`. Keep that tree read-only.
- Leave released [migrations](packages/module/src/database/migrations.ts) intact. Existing sites verify their checksums on upgrade. Check [what backups include](packages/module/src/backup.ts) when adding tables.
- When changing the protocol for sites, CLI commands or added modules, run `pnpm test:files promise.test.ts` from the root to check compatibility across packages.
- Use [the root test commands](CONTRIBUTING.md#choose-tests) for focused runs. Turbo's `--only` can test a stale build.
- For changes that ship to site builders, [add a changeset](CONTRIBUTING.md#release-an-alpha). Changesets manages the versions.

## Money and numbers

- Use `@repo/definition/numbers` to read and write amounts and decimals. Name who wrote a text with `source`, and pass the locale of the page that showed the input. Refuse an ambiguous number. Never choose its meaning from a delimiter, a browser header or the digits.
- Do all math with amounts and rates through one of two entry points with the same rules. Server code uses `@repo/definition/numbers/server`, which counts with Effect's BigDecimal. Code that a browser or a site loads uses `math` from `@repo/definition/numbers/site`, which has big.js. Write a rule that both need once, as a function of the calculator, as [tax-rules.ts](modules/shop/src/rules/tax-rules.ts) does.
- Give an amount its currency with `moneyOf` or `fromWire`, and keep it through the math. `exact`, `sumOf`, `partOf` and `shares` are for rates, counts, and the lines of one order or document, which says its currency once.
- Stay exact until the result is stored or sent, and name the rounding there. Pass a fraction as text or to `ratio`, never as a number. `units` throws for a result too large to count. Use `fitting` where somebody typed the number, and say so there.
- Amounts are whole minor units in SDK values, messages, storage and JSON. Take the number of decimals from `decimalsOf`. Never let a BigDecimal, a Big or a bigint out of the math. Usage costs use BigDecimal directly.
- In Studio, bind an edited price to its market and currency. Never give its units another currency.

## Dates and times

- Use `@repo/definition/time` for calendar math, zone conversion and parsing. Keep ISO days separate from instants. Use `addDays` for calendar days and fixed durations for elapsed time. Use `dayRange` for inclusive dates with an exclusive end instant.
- Read the time once per decision. Use Effect's `Clock.currentTimeMillis` in modules, `useClock().today` or `useNow()` in Studio, and `site.today()`, `site.dayRange()` or `site.now()` in site code. Pass the reference day to live labels. Include the year in saved text.
- Reject skipped times entered by hand. Keep the offset and precision of existing instants. Use Temporal locally and keep dates, strings and epoch milliseconds at SDK, storage and Worker boundaries.
