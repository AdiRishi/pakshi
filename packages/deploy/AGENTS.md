# Standalone deployments

- Distinguish [the live Worker version from the site release](src/site/versions/replace-live.ts). Rotating a secret changes the Worker version alone. Recheck the live version before replacing a Worker to detect rotations since planning. Cloudflare cannot make that check and the switch atomic.
- [Test the candidate beside the live site](src/site/versions/switch.ts), then switch visitors before activating the release in the Runtime. [Activation can fail](tests/integration/activation.test.ts) after visitors already see the new pages. Preserve the unfinished deployment so the next command can recover.
- A rollback needs today's secrets. Keep the previous release's hashed scripts available for open tabs and retain search for releases that still use it. [Deployment tests](tests/integration/deploy.test.ts) cover these cases.
