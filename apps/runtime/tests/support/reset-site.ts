import { siteObjectName } from "@repo/definition/hosting";
import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { aroundEach, beforeEach } from "vitest";

// workerd's reset only clears live objects. Reopen the site's SQLite and R2
// bindings before the shared beforeEach reset, even after an idle file import.
aroundEach(async (run) => {
  await Promise.all([
    runInDurableObject(env.OBJECT.getByName(siteObjectName), (_, { storage }) => storage.sync()),
    env.FILES.list({ limit: 1 }),
    env.DEPLOYERS?.list({ limit: 1 }),
  ]);
  await run();
});

// Clear the site's in-memory history after the old object can no longer write to it.
beforeEach(async () => {
  await env.SITE.fetch("https://site/reset");
});
