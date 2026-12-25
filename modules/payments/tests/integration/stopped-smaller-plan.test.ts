import { it } from "vitest";

import { day } from "../site.ts";
import { buy, expectSameEnd, gold, silver, stopPlan, wait } from "../stopping.ts";

it("ends the same way wherever a Worker is stopped: a smaller plan that waits, starts and ends", async () => {
  await expectSameEnd([buy(gold), buy(silver), wait(32 * day), stopPlan, wait(35 * day)]);
}, 60_000);
