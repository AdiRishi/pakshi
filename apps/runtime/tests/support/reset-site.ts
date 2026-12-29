import { env } from "cloudflare:workers";
import { beforeEach } from "vitest";

// Resetting Worker storage leaves the site's in-memory event history intact.
beforeEach(async () => {
  await env.SITE.fetch("https://site/reset");
});
