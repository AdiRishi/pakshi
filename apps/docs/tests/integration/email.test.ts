import { expect, it } from "vitest";

import { local } from "../local";

it("keeps the visitor's private question out of both emails", async () => {
  const message = "My scan is overdue";
  await local.submit("enquiries", { name: "Jo", email: "jo@example.com", message });
  const inbox = await local.emails();
  expect(inbox.map(({ to }) => to).sort()).toEqual(["developer@example.com", "jo@example.com"]);
  for (const email of inbox) {
    expect(email.subject).not.toContain(message);
    expect(email.text).not.toContain(message);
  }
});
