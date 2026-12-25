import { startTestSite } from "pakshi/testing";
import { afterAll, expect, it } from "vitest";

import { openHome } from "../src/pages";
import { site } from "../src/site";

const local = await startTestSite(site);
afterAll(() => local.stop());

it("shows the same day in a server function and on the page", async () => {
  const asha = await local.visitor();
  const { today } = await asha.run(openHome);
  expect(await (await asha.fetch("/")).text()).toContain(today);
  await local.advance("2 days");
  expect((await asha.run(openHome)).today).not.toBe(today);
});
