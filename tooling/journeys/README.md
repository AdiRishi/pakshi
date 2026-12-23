# Check a release on deployed sites

Run this check only on dedicated Weekend Walks test sites. It publishes a required question and leaves five enquiries in each inbox. The Playwright suite in CI runs local sites only.

Start each target on the same build. Prepare a second build that changes a browser file, such as a version with a different heading. In a Node script at the repository root, call the helper with your deployment functions.

```ts
import { checkRelease } from "./tooling/journeys/tests/check-release.ts";

const runId = crypto.randomUUID();
for (const { env, deploy, rollback } of targets) {
  const submissions = await checkRelease({ env, runId, deploy, rollback });
  console.table(submissions);
}
```

Each target supplies two async functions. `deploy()` switches to the second build and waits until it serves requests. `rollback()` restores the first build and waits for it to serve requests. Once `deploy()` resolves, the helper calls `rollback()` even if a check fails. A rejected deployment leaves recovery to the publisher.

Supply these values in `env`, which defaults to `process.env`.

| Variable                   | Value                                                                          |
| -------------------------- | ------------------------------------------------------------------------------ |
| `PAKSHI_SITE_URL`          | The visitor URL                                                                |
| `PAKSHI_STAFF_URL`         | The staff API base URL, including `/projects/{project}/staff` on managed sites |
| `PAKSHI_STAFF_HEADER_FILE` | Path to a file containing `Authorization: Bearer <token>`                      |
| `PAKSHI_ACCESS_FILE`       | For private sites, path to a file containing `X-Pakshi-Access: <token>`        |

Use one fresh run ID across all targets. The browser sends matching idempotency keys with different contact addresses. The helper checks both open tabs after their respective switches. Each tab downloads its original files again, calls the current server function and submits its existing answers. After rollback, the helper checks the inbox and opens each receipt.
