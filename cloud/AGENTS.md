# Pakshi Cloud

- The Cloud site records what a team wants. The engine changes the hosting account. Validate engine inputs at [the engine boundary](engine/src/door.ts), including values used in hostnames, paths and bucket keys.
- Keep project script, secret and domain changes under [the project lease](projects/src/lease.ts). An overlapping upload can silently lose a secret rotation.
- Use [deployment steps](projects/src/deploy/step.ts) so each change rechecks what the team wants. A newer request can supersede a running deployment. Record the release through [`noteRelease`](site/src/projects/converge.ts) before visitors can reach it.
- In [deployment tests](projects/tests/integration/stopped-changes.test.ts), simulate an interruption before and after a write, then resume the run. Check which release serves visitors and which runs jobs.
- Bind [publication and rollback approvals](site/tests/integration/approvals.test.ts) to the reviewed state. A stale approval must leave a colleague's deployment and secrets intact.
