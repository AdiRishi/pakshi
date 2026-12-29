import { expect, it } from "vitest";

import { takeCall } from "../../src/handlers/calls";
import { site } from "../../src/site";
import { local } from "../local";

it("reminds staff about open web and phone enquiries a day after each arrives", async () => {
  await local.submit("requests", { message: "Opening hours?" });
  await local.submit("requests", { message: "Any cancellations?" });
  const desk = await local.visitor();
  const waiting = await desk.run(async () => {
    const requests = site.system.data.requests;
    const [answered] = await requests.all({ where: { message: "Opening hours?" } });
    const [open] = await requests.all({ where: { message: "Any cancellations?" } });
    expect.assert(answered && open);
    await requests.update(answered.id, { answered: true });
    return open;
  });
  await local.advance("23 hours");
  expect(await local.emails()).toMatchObject([
    {
      to: "developer@example.com",
      subject: "Unanswered requests",
      text: expect.stringMatching(/\b1\b/u),
    },
  ]);
  const call = await desk.run(() => takeCall("Can I reschedule?"));
  await local.advance("2 hours");
  expect(await local.emails()).toMatchObject([
    { subject: "Unanswered requests" },
    {
      to: "developer@example.com",
      subject: "A request has waited a day",
      text: expect.stringContaining(waiting.id),
    },
  ]);
  await local.advance("23 hours");
  expect((await local.emails()).at(-1)).toMatchObject({
    subject: "A request has waited a day",
    text: expect.stringContaining(call),
  });
});
