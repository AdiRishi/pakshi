import type { SiteDefinition } from "@repo/definition";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

import { backupRules } from "../../src/modules.ts";
import { openDeployer } from "./deployer.ts";

const definition: SiteDefinition = {
  format: 1,
  name: "A site",
  timeZone: "Europe/London",
  languages: ["en"],
  collections: {},
  pages: {},
  secrets: [],
  handlers: { events: [], jobs: [], actions: [], reports: [], workflows: [] },
};

it("only has rules for a backup that fit the tables of the modules", async () => {
  const { get, post } = await openDeployer();
  await post("/deploy/prepare", JSON.stringify(definition));
  const { without, files, afterwards, withoutKey } = backupRules;
  const statements = [
    ...without.map((table) => `DELETE FROM ${table}`),
    ...files,
    ...afterwards.map((sql) => sql.replaceAll("$moment", "0")),
    ...withoutKey,
  ];
  const answers = await env.DB.batch(statements.map((sql) => env.DB.prepare(sql)));
  expect(answers.every(({ success }) => success)).toBe(true);
  expect((await get("/deploy/backup")).status).toBe(404);
});

it("gives and takes the files of a backup", async () => {
  const { get, post, put } = await openDeployer();
  await put("/deploy/file?key=files%2Fone", "a photo");
  expect(await (await get("/deploy/file?key=files%2Fone")).text()).toBe("a photo");
  expect((await get("/deploy/file?key=files%2Ftwo")).status).toBe(410);
  const known = await post("/deploy/files/known", JSON.stringify(["files/one", "files/two"]));
  expect(await known.json()).toEqual(["files/one"]);
});

it("opens with a key only what the key is for", async () => {
  const everything = await openDeployer();
  await everything.post("/deploy/prepare", JSON.stringify(definition));
  const path = "/deploy/file?key=files%2Fsecret";
  await everything.put(path, "a photo");
  const email = JSON.stringify({ email: "me@example.com" });
  const statusesFor = async (purpose: "import" | "backup" | "restore") => {
    const { get, post, put } = await openDeployer("https://runtime", purpose);
    const answers = [
      await get(path),
      await put(path, "a photo"),
      await post("/deploy/owner", email),
    ];
    return answers.map(({ status }) => status);
  };
  expect(await statusesFor("import")).toEqual([404, 404, 404]);
  expect(await statusesFor("backup")).toEqual([200, 404, 404]);
  expect(await statusesFor("restore")).toEqual([404, 200, 404]);
});
