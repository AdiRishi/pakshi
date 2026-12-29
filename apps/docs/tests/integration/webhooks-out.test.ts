import { expect, it } from "vitest";

import { site } from "../../src/site";
import { local } from "../local";

it("sends a distinct reference for each request even when the messages match", async () => {
  const desk = await local.visitor();
  const request = { message: "Please call my doctor" };
  await local.submit("requests", request);
  await local.submit("requests", request);
  const records = await desk.run(() => site.system.data.requests.all());
  expect(records).toHaveLength(2);
  const messages = local.sentTo("desk");
  expect(messages).toHaveLength(2);
  for (const { id } of records) expect(messages).toContainEqual({ requestId: id });
});
