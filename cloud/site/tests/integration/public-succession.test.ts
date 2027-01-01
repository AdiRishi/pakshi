import { installationSettings } from "@repo/cloud-contract/installation-settings";
import { afterAll, expect, it } from "vitest";

const { join } = installationSettings;
Object.assign(installationSettings, { join: "anyone" });
afterAll(() => {
  Object.assign(installationSettings, { join });
});

const { checkSuccession } = await import("../succession");
const { local } = await import("../cloud");
const { draw } = await import("../draw");
checkSuccession("public");

it("doesn't ask a newcomer to a public installation for an allowed domain", async () => {
  const { text } = await draw(await local.visitor(), "/sign-in");
  expect(text).toContain("Use any email address");
  expect(text).not.toContain("allowed domain");
});
