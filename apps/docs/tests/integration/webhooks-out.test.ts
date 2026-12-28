import { expect, it } from "vitest";

import { site } from "../../src/site";
import { local } from "../local";

it("sends the booking desk only the new request's ID", async () => {
  await local.submit("requests", { message: "Please call my doctor" });
  const desk = await local.visitor();
  const [request] = await desk.run(() => site.system.data.requests.all());
  expect.assert(request);
  expect(local.sentTo("desk")).toEqual([{ requestId: request.id }]);
});
