import { it } from "vitest";

import { day } from "../site.ts";
import { buy, expectSameEnd, gold, refundLast, silver, wait } from "../stopping.ts";

it("ends the same way wherever a Worker is stopped: an upgrade that renews and is refunded", async () => {
  await expectSameEnd([buy(silver), wait(15 * day), buy(gold), wait(20 * day), refundLast]);
}, 60_000);
