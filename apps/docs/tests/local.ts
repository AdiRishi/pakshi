import { startTestSite } from "pakshi/testing";
import { afterAll } from "vitest";

import { site } from "../src/site";

export const local = await startTestSite(site, { now: "2027-04-20" });
afterAll(() => local.stop());
