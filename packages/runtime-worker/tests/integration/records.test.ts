import content from "@pakshi/content-runtime";
import data from "@pakshi/data-runtime";
import type { Change, Draft, StaffConfig } from "@repo/content-contract";
import type { CommitResult, StoredRecord } from "@repo/data-contract";
import type { JsonObject } from "@repo/protocol";
import type { Title } from "@repo/studio-contract/site";
import { createExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { assert, beforeAll, expect, it } from "vitest";

import Runtime, { install, SiteApi } from "../../src/index.ts";
import { memoryQueue, setUp, siteClient } from "../client.ts";

beforeAll(() => {
  install(content);
  install(data);
});

const name = { type: "text", required: true } as const;
const dentist = { type: "reference", collection: "dentists" } as const;

async function clinic() {
  const bindings = {
    DB: env.DB,
    FILES: env.FILES,
    LIMITER: env.LIMITER,
    IMAGES: env.IMAGES,
    MODULE_SECRET: "one long secret for each environment",
    JOBS: memoryQueue().queue,
    RUN_ID: "clinic",
    MODE: "simulated",
    SITE_ORIGIN: "https://clinic.example",
    STAFF_TOKEN: "operator",
    CONFIG: {
      modules: [
        {
          id: "content",
          runtime: "@pakshi/content-runtime",
          options: {
            defaultLocale: "en",
            locales: ["en"],
            collections: {
              dentists: {
                publishing: true,
                fields: { name, joined: { type: "datetime" }, mentor: dentist },
              },
            },
          },
        },
        {
          id: "data",
          runtime: "@pakshi/data-runtime",
          options: {
            collections: {
              visits: {
                fields: { patient: name, dentist, helpers: { ...dentist, many: true } },
              },
            },
            published: ["dentists"],
          },
        },
      ],
    },
  } as const;
  const runtime = new Runtime(createExecutionContext(), bindings);
  function staff(path: string, input: JsonObject | null, permissions?: string[]) {
    return runtime.fetch(
      new Request("https://staff/" + path, {
        method: "POST",
        body: JSON.stringify(input),
        headers: {
          Authorization: "Bearer operator",
          ...(permissions && {
            "X-Pakshi-Staff": "reception",
            "X-Pakshi-Permissions": JSON.stringify(permissions),
          }),
        },
      }),
    );
  }
  await setUp(runtime, bindings);
  const config = await (await staff("api/content/config", null)).json<StaffConfig>();
  const { fieldsVersion = "" } = config.collections["dentists"] ?? {};
  const shown = { collection: "dentists", fieldsVersion };
  async function change(operation: string, input: JsonObject): Promise<Draft> {
    const answer = await staff("api/content/" + operation, { ...shown, ...input });
    assert(answer.ok, await answer.clone().text());
    const result = await answer.json<Change>();
    assert(result.status === "saved", JSON.stringify(result));
    return result.draft;
  }
  const write = (values: JsonObject) => change("save", { locale: "en", data: values });
  const decide = (draft: Draft, decision: "publish" | "withdraw") => {
    const { id, locale, version } = draft;
    return change(decision, { id, locale, version });
  };
  const site = siteClient(new SiteApi(createExecutionContext(), bindings));
  return { staff, write, decide, site };
}

it("includes only what a visitor could see of the entries a record points at", async () => {
  const { write, decide, site } = await clinic();
  const joined = "2026-03-02T09:00:00.000Z";
  const mentor = await write({ name: "Dr Hidden" });
  const marlow = await decide(
    await write({ name: "Dr Marlow", joined, mentor: mentor.id }),
    "publish",
  );
  const chen = await write({ name: "Dr Chen" });
  const visit = {
    type: "create",
    collection: "visits",
    id: "one",
    key: "form-1",
    values: { patient: "Asha", dentist: marlow.id, helpers: [marlow.id] },
  };
  const commit = (...operations: JsonObject[]) =>
    site.invoke<CommitResult>("data", "commit", operations);
  const refused = (...fields: string[]) => ({
    status: "invalid",
    operation: 0,
    errors: Object.fromEntries(fields.map((field) => [field, "reference"])),
  });
  const wrong = { patient: "Asha", dentist: "nobody", helpers: [marlow.id, chen.id] };
  expect(await commit({ ...visit, values: wrong })).toEqual(refused("dentist", "helpers"));
  expect(await commit(visit)).toMatchObject({ status: "saved" });
  const read = () =>
    site.invoke<StoredRecord | null>("data", "get", {
      collection: "visits",
      id: "one",
      include: ["dentist", "helpers"],
    });
  const entry = { id: marlow.id, data: { name: "Dr Marlow", joined, mentorId: null } };
  const found = await read();
  expect(found).toMatchObject({
    dentistId: marlow.id,
    dentist: entry,
    helpersIds: [marlow.id],
    helpers: [entry],
  });
  expect(JSON.stringify(found)).not.toContain(mentor.id);

  await decide(marlow, "withdraw");
  expect(await read()).toMatchObject({ dentistId: marlow.id, dentist: null, helpers: [] });
  const change = (changes: JsonObject) => ({
    type: "update",
    collection: "visits",
    id: "one",
    changes,
  });
  // The visit keeps the dentist it has, and a repeated form still finds it.
  const kept = { patient: "Asha Rao", dentist: marlow.id, helpers: [marlow.id] };
  expect(await commit(change(kept))).toMatchObject({ status: "saved" });
  expect(await commit({ ...visit, id: "again" })).toMatchObject({ status: "exists" });
  expect(await commit({ ...visit, id: "two", key: "form-2" })).toEqual(
    refused("dentist", "helpers"),
  );
  expect(await commit(change({ helpers: [marlow.id, chen.id] }))).toEqual(refused("helpers"));
});

it("lets staff without access to Content choose a published entry by its title", async () => {
  const { staff, write, decide } = await clinic();
  const marlow = await decide(await write({ name: "Dr Marlow" }), "publish");
  const adams = await decide(await write({ name: "Dr Adams" }), "publish");
  const hidden = await write({ name: "Dr Hidden" });
  const reception = ["data.manage"];
  const titles = async (input: JsonObject) => {
    const answer = await staff(
      "api/data/visits.titles",
      { collection: "dentists", ...input },
      reception,
    );
    return answer.json<readonly Title[]>();
  };
  const choices = [
    { id: adams.id, title: "Dr Adams" },
    { id: marlow.id, title: "Dr Marlow" },
  ];
  expect(await titles({})).toEqual(choices);
  expect(await titles({ search: "MARL" })).toEqual([choices[1]]);
  expect(await titles({ ids: [hidden.id, adams.id] })).toEqual([choices[0]]);
  expect((await staff("api/content/list", { collection: "dentists" }, reception)).status).toBe(403);
  const other = await staff("api/data/visits.titles", { collection: "dentists" }, ["inbox.read"]);
  expect(other.status).toBe(403);

  const values = { patient: "Asha", dentist: marlow.id };
  const saved = await staff("api/data/visits.create", { key: "add-1", values }, reception);
  expect(await saved.json()).toMatchObject({ status: "saved" });
  const listed = await staff("api/data/visits.list", {}, reception);
  expect(await listed.json()).toMatchObject({ items: [{ dentist: marlow.id }] });
});
