import { expect, it } from "vitest";

import { openDeployer } from "../integration/deployer.ts";

it("lets a deployment use the next version while visitors get the one before, and switches both ways", async () => {
  const { get, post } = await openDeployer();
  const answering = async (headers = {}) => {
    const about = await get("/deploy/backup", headers);
    return (await about.json<{ version: string }>()).version;
  };
  const switchTo = (to: string) => post("/deploy/runtime", JSON.stringify({ to }));

  expect(await answering()).toBe("before");
  expect(await answering({ "Pakshi-Version": "next" })).toBe("next");
  expect((await get("/deploy/backup", { "Pakshi-Version": "other" })).status).toBe(404);

  await switchTo("next");
  expect(await answering()).toBe("next");
  expect(await answering({ "Pakshi-Version": "before" })).toBe("before");
  await switchTo("before");
  expect(await answering()).toBe("before");
  expect((await switchTo("other")).status).toBe(422);
});
