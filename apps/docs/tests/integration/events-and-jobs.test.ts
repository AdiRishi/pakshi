import { expect, it } from "vitest";

import { site } from "../../src/site";
import { local } from "../local";

it("counts and reminds staff only about requests still unanswered the following day", async () => {
  await local.submit("requests", { message: "Opening hours?" });
  await local.submit("requests", { message: "Any cancellations?" });
  const desk = await local.visitor();
  await desk.run(async () => {
    const requests = site.system.data.requests;
    const [first] = await requests.all({ where: { message: "Opening hours?" } });
    expect.assert(first);
    await requests.update(first.id, { answered: true });
  });
  await local.advance("23 hours");
  expect(await local.emails()).toMatchObject([
    { to: "developer@example.com", text: expect.stringMatching(/\b1\b/u) },
  ]);
  await local.advance("2 hours");
  const notices = await local.emails();
  expect(notices).toHaveLength(2);
  expect(notices[1]?.to).toBe("developer@example.com");
});
