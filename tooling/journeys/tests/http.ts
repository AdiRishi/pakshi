import { setTimeout as sleep } from "node:timers/promises";

import type { APIResponse, Page } from "@playwright/test";

export async function authenticatedResponse(pending: Promise<APIResponse>) {
  // Playwright includes request headers in connection errors.
  const response = await pending.catch(() => {
    throw new Error("Could not complete the authenticated request.");
  });
  if (!response.ok()) throw new Error(`${response.url()} returned ${response.status()}`);
  return response;
}

/** Delivers the next write but loses its reply, as a dropped connection does. */
export async function loseReply(page: Page, path: string) {
  await page.route(
    (url) => url.pathname.endsWith(path),
    async (route) => {
      await route.fetch();
      await route.abort();
    },
    { times: 1 },
  );
}

/** Waits for the next minute if this one is almost over. Rate limits start again on the minute. */
export async function roomInMinute() {
  const left = 60_000 - (Date.now() % 60_000);
  if (left < 10_000) await sleep(left);
}
