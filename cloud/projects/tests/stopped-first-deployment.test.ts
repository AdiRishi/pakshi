import { expect, it } from "vitest";

import { stopDeploymentEverywhere } from "./stopping.ts";

it.each([{ applied: false }, { applied: true }])(
  "finishes a first deployment that stopped anywhere ($applied)",
  async ({ applied }) => {
    expect(await stopDeploymentEverywhere({ first: true, applied })).toBeGreaterThan(10);
  },
);
