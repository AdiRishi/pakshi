import { createHmac } from "node:crypto";

import { fromPakshi } from "@repo/definition/hosting";
import { runtimeWorker, startLocalRuntime } from "@repo/local";
import { createStaffClient } from "@repo/staff-client";
import { defineSite, field, records } from "pakshi";
import { createSiteWorker, endHandlers, startHandlers } from "pakshi/worker";
import { assert, expect, it, onTestFinished } from "vitest";

function release(parcels: string[]) {
  const site = defineSite({
    name: "Warehouse",
    timeZone: "Europe/London",
    languages: ["en-GB"],
    data: { arrivals: records({ fields: { parcel: field.text() } }) },
    secrets: ["DOOR_KEY"],
  });
  startHandlers("deliveries.ts");
  site.webhook("arrived", {
    signedWith: { secret: "DOOR_KEY", as: "standard" },
    input: { parcel: field.select({ options: parcels }) },
    async run({ input }) {
      await site.system.data.arrivals.create(input);
    },
  });
  endHandlers("deliveries.ts");
  return createSiteWorker({ site, handler: { fetch: () => new Response(null, { status: 404 }) } });
}

it("records one arrival when staff replay a rejected shipment on a new release and the sender retries", async () => {
  const address = "https://warehouse.test";
  let worker = release(["rice", "wheat"]);
  const runtime = await startLocalRuntime({
    worker: await runtimeWorker(),
    address,
    site: (request) => worker.fetch(request, bindings, fromPakshi),
  });
  onTestFinished(() => runtime.stop());
  const key = Buffer.from("a key of the door");
  const bindings = { PAKSHI: { fetch: runtime.ask }, DOOR_KEY: `whsec_${key.toString("base64")}` };
  const activate = async () => {
    const definition = await worker.fetch(
      new Request(address + "/pakshi/definition"),
      bindings,
      fromPakshi,
    );
    await runtime.use(await definition.json());
  };
  const staff = createStaffClient({ send: runtime.askAsStaff });
  const arrivals = async () =>
    (
      await staff.call("records.list", {
        collection: "arrivals",
        show: "all",
        search: null,
        where: {},
        orderBy: [],
        limit: 10,
        cursor: null,
      })
    ).items.map(({ values }) => values["parcel"]);
  const ship = async () => {
    const body = '{"parcel":"tea"}';
    const id = "msg_tea";
    const at = String(Math.floor(Date.now() / 1000));
    const signature = createHmac("sha256", key).update(`${id}.${at}.${body}`).digest("base64");
    const response = await worker.fetch(
      new Request(address + "/pakshi/hooks/arrived", {
        method: "POST",
        body,
        headers: {
          "webhook-id": id,
          "webhook-timestamp": at,
          "webhook-signature": `v1,${signature}`,
        },
      }),
      bindings,
    );
    await runtime.settle();
    return response.status;
  };
  await activate();
  expect(await ship()).toBe(422);
  expect(await arrivals()).toEqual([]);
  const problem = (await staff.call("attention.list", {})).find((item) => item.failedJobs);
  assert.isDefined(problem?.failedJobs);

  worker = release(["rice", "wheat", "tea"]);
  await activate();
  await staff.call("jobs.run_again", { ids: problem.failedJobs.ids });
  await runtime.settle();
  expect(await arrivals()).toEqual(["tea"]);
  expect(await ship()).toBe(204);
  expect(await arrivals()).toEqual(["tea"]);
});
