import { expect, it } from "vitest";

import { local } from "../local";

it("alerts reception without copying a visitor's private enquiry into the email", async () => {
  await local.submit("enquiries", { email: "jo@example.com", message: "My scan is overdue" });
  expect(await local.emails()).toMatchObject([
    { to: "developer@example.com", text: expect.not.stringContaining("My scan is overdue") },
  ]);
});
