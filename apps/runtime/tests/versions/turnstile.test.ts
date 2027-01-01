import { expect, it } from "vitest";

import { openSite, onSite, siteOf } from "../support/studio.ts";

it("keeps a production form closed when widget credentials are absent", async () => {
  await openSite(
    siteOf({
      turnstile: true,
      collections: { contact: { made: "form", fields: { body: { kind: "text" } } } },
    }),
  );
  expect((await onSite("/pakshi/turnstile")).status).toBe(503);
  const attempt = await onSite("/pakshi/forms/contact", {
    method: "POST",
    body: new URLSearchParams({
      body: "Hello",
      "pakshi.turnstile": "local-fa75cafcc9f6de54388e7b3e52a415a8",
    }),
    headers: { Accept: "application/json" },
  });
  expect(attempt.status).toBe(503);
  expect(await attempt.json()).toMatchObject({
    message: "Verification is unavailable. Please try again shortly.",
  });
});
