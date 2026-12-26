import { AsyncLocalStorage } from "node:async_hooks";

import { env } from "cloudflare:workers";
import { expect, it, onTestFinished } from "vitest";

import { openPlatform } from "../src/platform";
import { site } from "../src/site";
import { local } from "./cloud";

it("still knows its request when the engine calls it back", async () => {
  // As from another Worker, which has nothing of the request that asked it.
  const elsewhere = AsyncLocalStorage.snapshot();
  const { ENGINE } = env;
  onTestFinished(() => void Object.assign(env, { ENGINE }));
  const converge: typeof ENGINE.converge = async (_, { wanted }) => {
    await elsewhere(() => wanted());
    return { status: "later", reason: "It was asked." };
  };
  Object.assign(env, { ENGINE: { ...ENGINE, converge } });
  console.log("A");
  const visitor = await local.visitor();
  console.log("B");
  const wanted = async () => {
    await site.system.data.projects.count();
    return null;
  };
  const project = { id: crypto.randomUUID(), name: "walks" };
  expect(await visitor.run(() => openPlatform().converge(project, { wanted }))).toEqual({
    status: "later",
    reason: "It was asked.",
  });
});
