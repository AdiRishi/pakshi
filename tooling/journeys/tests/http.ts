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
