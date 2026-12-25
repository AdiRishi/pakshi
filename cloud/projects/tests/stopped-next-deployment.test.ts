import { expect, it } from "vitest";

import { stopDeploymentEverywhere } from "./stopping.ts";

it.each([{ applied: false }, { applied: true }])(
  "finishes another deployment that stopped anywhere ($applied)",
  async ({ applied }) => {
    expect(await stopDeploymentEverywhere({ first: false, applied })).toBeGreaterThan(10);
  },
);
