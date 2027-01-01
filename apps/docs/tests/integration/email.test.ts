import { expect, it } from "vitest";

import { confirmBooking } from "../../src/confirm";
import { local } from "../local";

it("keeps the visitor's private question out of both emails", async () => {
  const before = (await local.emails()).length;
  const message = "My scan is overdue";
  await local.submit("enquiries", { name: "Jo", email: "jo@example.com", message });
  const inbox = (await local.emails()).slice(before);
  expect(inbox.map(({ to }) => to).sort()).toEqual(["developer@example.com", "jo@example.com"]);
  for (const email of inbox) {
    expect(email.subject).not.toContain(message);
    expect(email.text).not.toContain(message);
    expect(email.html).not.toContain(message);
  }
});

it("sends the confirmed booking link once without the Studio sample", async () => {
  const before = (await local.emails()).length;
  const desk = await local.visitor();
  const confirm = () => confirmBooking("A/17", "ada@example.com", "23 May at 2 pm");
  await desk.run(confirm);
  await desk.run(confirm);
  const inbox = (await local.emails()).slice(before);
  expect(inbox).toMatchObject([
    {
      to: "ada@example.com",
      text: expect.stringContaining(
        "When\n23 May at 2 pm\n\nView booking\nhttps://portal.harbour.example/bookings/A%2F17",
      ),
    },
  ]);
  expect(inbox[0]?.text).not.toContain("/bookings/sample");
});
