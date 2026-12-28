# Website visits

Production reporting is opt-in. The operator supplies the Basin resources and a private Worker. A standalone account needs no Pakshi Cloud installation. Hosted projects can share a single reporting Worker. Local and dedicated preview Runtimes use independent in-memory samples of up to 10,000 events. Restarting the Runtime clears the sample. Reports that exceed the sample return `unavailable`.

## Operator setup

Follow the [public setup guide](../../docs/visits.mdx). The CLI package ships the independent reporting Worker and the authenticated stream definition in `node_modules/@pakshi/cli/visits/`. The deployment only binds an existing service. Verify a second site with the same route when sharing one Worker. Only the first site's counts should change.

The Runtime receives a service binding scoped through deployment props. The site Worker receives neither that binding nor the query credential. Only trusted operators should be able to bind to the reporting Worker. A hosted scope uses the installation and immutable project ID. Standalone deployments keep the initial version ID for the lifetime of the connection. Reconnecting after removal starts a new scope. External upload tools use `external-<Worker name>`. Retire the old scope before reusing an external name for a different site.

## Coverage, cost and retention

The collector records the site's calendar date and time zone at receipt. It counts arrivals, without identifying people or grouping sessions. An activation check and a nightly check send zero views. A complete period requires evidence for each day and both adjacent days on the same clock. The report keeps historical dates after a time zone change and flags mixed zones. Today's totals are provisional. The weekly and monthly periods cover the preceding 7 and 30 complete days. The yearly period covers the preceding 12 complete months.

`latestAt` is the last visible observation in the queried range, including checks. It cannot establish that every event arrived. `refreshedAt` records the read time. Missing coverage yields null counts where no views are known. Only two complete periods produce a comparison. A failed query, malformed reply or repeated inconsistency returns `unavailable`. The job queue can retry activation and nightly checks because each contributes zero views. Ordinary views never retry after an unconfirmed write. The Runtime logs the failure and marks the affected day in memory. Cloudflare can evict an idle object at any time. After eviction, a quiet day with a lost view can appear as zero. Monitor dropped records and sink failures independently.

There is no longer a limit of 120 views per network per minute. Automated requests can inflate counts and ingestion costs. Apply rate limits or bot controls at the edge where needed.

A report issues one daily aggregate query and up to three top-ten queries. If the totals disagree, the reader repeats the whole read once. The two attempts share an 18 second SQL deadline and use at most eight queries. One Runtime caches results per period for three minutes while incomplete and fifteen minutes once complete. Closed periods refresh too, so late events can change a prior comparison. Each SQL query has a minimum scan charge. Account for storage, writes, queries and catalog operations before enabling the service.

Schedule retention separately under the catalog operator's identity. Keep the current month plus 25 complete calendar months, including the extra boundary day used to verify the first comparison month. For a shared table, use the oldest cutoff across the sites. For example, in March 2026 delete only rows with `local_day < '2024-02-01'`. Commit deletions through an Iceberg client. For a retired site restrict deletion to its exact `site` key and repeat after outstanding batches settle. Expire obsolete snapshots and remove unreferenced files according to the catalog policy. Avoid deleting underlying R2 data files by age. The read-only Worker cannot perform this maintenance.
