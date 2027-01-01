import { installationSettings } from "@repo/cloud-contract/installation-settings";
import { afterAll } from "vitest";

const { join } = installationSettings;
Object.assign(installationSettings, { join: "anyone" });
afterAll(() => {
  Object.assign(installationSettings, { join });
});

const { checkSuccession } = await import("../succession");
checkSuccession("public");
