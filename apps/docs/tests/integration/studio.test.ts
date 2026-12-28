import { expect, it } from "vitest";

import { site } from "../../src/site";
import { local } from "../local";

it("removes only the answered enquiry from the waiting report and count", async () => {
  await local.submit("enquiries", { name: "Ada", message: "Are you open?" });
  await local.submit("enquiries", { name: "Jo", message: "Can I book?" });
  expect(await local.tile("open")).toBe(2);
  const desk = await local.visitor();
  const [ada] = await desk.run(() => site.system.data.enquiries.all({ where: { name: "Ada" } }));
  expect.assert(ada);
  await local.press("enquiries", "close", ada.id);
  expect(await local.report("waiting")).toEqual([{ name: "Jo" }]);
  expect(await local.tile("open")).toBe(1);
});
