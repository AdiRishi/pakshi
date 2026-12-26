import { expect, it } from "vitest";

import { openFolder } from "./run-command.ts";

it("says what to do outside a site's folder, in words and as JSON", async () => {
  const { pakshi } = await openFolder();
  const inWords = await pakshi("deploy");
  expect(inWords).toMatchObject({ code: 1, stdout: "" });
  expect(inWords.stderr).toContain("npm create pakshi");
  const asJson = await pakshi("deploy", "--json");
  expect(asJson).toMatchObject({ code: 1, stderr: "" });
  expect(JSON.parse(asJson.stdout)).toMatchObject({ error: { code: "NoSiteHere" } });
});

it("says how to sign in", async () => {
  const { pakshi, write } = await openFolder();
  await write("package.json", JSON.stringify({ dependencies: { pakshi: "1.0.0" } }));
  await write("pakshi.json", JSON.stringify({ account: "0".repeat(32), name: "shop" }));
  const { code, stderr } = await pakshi("status");
  expect(code).toBe(1);
  expect(stderr).toContain("CLOUDFLARE_API_TOKEN");
});

it("refuses a preview of a site that isn't on Pakshi Cloud, without a sign-in", async () => {
  const { pakshi, write } = await openFolder();
  await write("package.json", JSON.stringify({ dependencies: { pakshi: "1.0.0" } }));
  await write("pakshi.json", JSON.stringify({ account: "0".repeat(32), name: "shop" }));
  expect((await pakshi("preview")).stderr).toContain("only on Pakshi Cloud");
});

it("refuses to bind a site on Pakshi Cloud to another Worker, before it builds anything", async () => {
  const { pakshi, write } = await openFolder();
  await write("package.json", JSON.stringify({ dependencies: { pakshi: "1.0.0" } }));
  await write("pakshi.json", JSON.stringify({ cloud: "shop", services: { OTHER: "their-shop" } }));
  const { code, stderr } = await pakshi("deploy");
  expect({ code, stderr }).toEqual({
    code: 1,
    stderr: expect.stringContaining("can't be bound to other Workers"),
  });
});

it("says that it can't read the log of a project on Pakshi Cloud", async () => {
  const { pakshi, write } = await openFolder();
  await write("package.json", JSON.stringify({ dependencies: { pakshi: "1.0.0" } }));
  await write("pakshi.json", JSON.stringify({ cloud: "shop" }));
  const { code, stderr } = await pakshi("failures");
  expect({ code, stderr }).toEqual({
    code: 1,
    stderr: expect.stringContaining("Pakshi Cloud yet"),
  });
});
