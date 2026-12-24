import assert from "node:assert/strict";
import { test } from "node:test";

import { rollback } from "@repo/standalone";
import * as Schema from "effect/Schema";

import { account, bundle, forms, interrupted, onEachHost, refuse, seal } from "./host.ts";
import { buyer, pay, selling } from "./shop.ts";

const price = async (url: string) => /£\d+\.\d\d/u.exec(await (await fetch(url)).text())?.[0];

await onEachHost(
  "a deployment changes an offer's price without changing a checkout that already started",
  async (context, account) => {
    const { publish, call } = await account(context);
    await publish(seal("shop", selling(500)));
    const visitor = await buyer(call);
    const early = await visitor.start("early");
    const accept = refuse(context, "/schema/begin");
    await assert.rejects(publish(seal("sale", selling(400))), /Refused/u);
    accept();
    assert.equal(await price((await visitor.start("after the failure")).action.url), "£5.00");
    await publish(seal("sale", selling(400)));
    assert.equal(await price((await visitor.start("late")).action.url), "£4.00");
    assert.equal(await price(early.action.url), "£5.00");
  },
);

// A job finishes the purchase, and only standalone delivers jobs to its Runtime by itself.
await test("a release cannot drop payments until the open purchases are finished", async (context) => {
  const { publish, page, call } = await account(context);
  await publish(seal("shop", selling(500)));
  const visitor = await buyer(call);
  const { checkoutId, action } = await visitor.start("map");
  const closed = seal("closed", { modules: [forms()] });
  await assert.rejects(
    publish(closed),
    new RegExp(`Keep payments until its open work is finished: ${checkoutId}`, "u"),
  );
  assert.equal(await page(), "shop");
  assert.equal((await pay(action.url)).status, 303);
  // The purchase is only finished once the order exists.
  for (let attempt = 0; attempt < 50; attempt++) {
    const { fulfilment } = Schema.decodeUnknownSync(Schema.Struct({ fulfilment: Schema.String }))(
      await visitor.status(checkoutId),
    );
    if (fulfilment === "fulfilled") break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  await publish(closed);
  assert.equal(await page(), "closed");
});

await onEachHost(
  "a rollback waits for a purchase made on a release that was never confirmed",
  async (context, account) => {
    const { publish, open, call, page } = await account(context);
    await publish(seal("first", { modules: [forms()] }));
    await publish(seal("second", { modules: [forms()] }));
    await assert.rejects(
      publish(seal("shop", selling(500)), "simulated", interrupted(open, "after the switch")),
      /Connection lost/u,
    );
    const { checkoutId, action } = await (await buyer(call)).start("map");
    const restore = () => rollback({ ...bundle, settings: {} }, open);
    await assert.rejects(
      restore(),
      new RegExp(`Keep payments until its open work is finished: ${checkoutId}`, "u"),
    );
    assert.equal(await page(), "shop");
    assert.equal(await price(action.url), "£5.00");
  },
);
