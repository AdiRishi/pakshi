import type { APIResponse } from "@playwright/test";

export async function authenticatedResponse(pending: Promise<APIResponse>) {
  // Playwright includes request headers in connection errors.
  const response = await pending.catch(() => {
    throw new Error("Could not complete the authenticated request.");
  });
  if (!response.ok()) throw new Error(`${response.url()} returned ${response.status()}`);
  return response;
}
