import * as Schema from "effect/Schema";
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

it("asks where to sign in before it shares the name of this computer", async () => {
  const { pakshi } = await openFolder();
  const { code, stdout, stderr } = await pakshi("login");
  expect({ code, stdout }).toEqual({ code: 1, stdout: "" });
  expect(stderr).toContain("PAKSHI_CLOUD");
});

it("asks for a scoped account token before hosting outside a project", async () => {
  const { pakshi } = await openFolder();
  const { code, stderr } = await pakshi("host", "--name", "club");
  expect(code).toBe(1);
  expect(stderr).toContain("CLOUDFLARE_API_TOKEN");
  const link = new URL(stderr.match(/https:\/\/dash\.cloudflare\.com\/\?\S+/u)?.[0] ?? "");
  expect(link.searchParams.get("name")).toBe("club");
  expect(link.searchParams.get("to")).toBe("/:account/api-tokens");
  const permissions = Schema.decodeSync(Schema.fromJsonString(Schema.Json))(
    link.searchParams.get("permissionGroupKeys") ?? "[]",
  );
  expect(permissions).toContainEqual({ key: "workers_scripts", type: "edit" });
  expect(permissions).toContainEqual({ key: "workers_observability", type: "read" });
  expect(permissions).not.toContainEqual(expect.objectContaining({ key: "api_tokens" }));
});

it("rejects a shortened Runtime hash before asking for account access", async () => {
  const { pakshi } = await openFolder();
  const result = await pakshi("host", "--approved-runtime-additions", "2733a76bdaed", "--json");
  expect(result.code).toBe(1);
  expect(JSON.parse(result.stdout)).toMatchObject({
    error: { code: "HostError", message: expect.stringContaining("SHA-256") },
  });
});
