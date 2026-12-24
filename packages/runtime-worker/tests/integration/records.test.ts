import content from "@pakshi/content-runtime";
import data from "@pakshi/data-runtime";
import type { Change, Draft, StaffConfig } from "@repo/content-contract";
import type { CommitResult, StoredRecord } from "@repo/data-contract";
import type { JsonObject } from "@repo/protocol";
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
                fields: { name, mentor: dentist },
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

it("shows visitors and staff without Content only the published entries of a reference", async () => {
  const { staff, write, decide, site } = await clinic();
  const hidden = await write({ name: "Dr Hidden" });
  const marlow = await decide(await write({ name: "Dr Marlow", mentor: hidden.id }), "publish");
  const visit = (id: string, dentist: string) => ({
    type: "create",
    collection: "visits",
    id,
    values: { patient: "Asha", dentist, helpers: [marlow.id] },
  });
  const commit = (operation: JsonObject) =>
    site.invoke<CommitResult>("data", "commit", [operation]);
  expect(await commit(visit("one", hidden.id))).toMatchObject({ errors: { dentist: "reference" } });
  expect(await commit(visit("one", marlow.id))).toMatchObject({ status: "saved" });

  const read = () =>
    site.invoke<StoredRecord | null>("data", "get", {
      collection: "visits",
      id: "one",
      include: ["dentist", "helpers"],
    });
  const found = await read();
  const entry = { id: marlow.id, data: { name: "Dr Marlow", mentorId: null } };
  expect(found).toMatchObject({ dentist: entry, helpers: [entry] });
  expect(JSON.stringify(found)).not.toContain(hidden.id);

  const reception = ["data.manage"];
  const choices = { collection: "dentists", ids: [hidden.id, marlow.id] };
  const titles = await staff("api/data/visits.titles", choices, reception);
  expect(await titles.json()).toEqual([{ id: marlow.id, title: "Dr Marlow" }]);
  expect((await staff("api/content/list", { collection: "dentists" }, reception)).status).toBe(403);

  await decide(marlow, "withdraw");
  expect(await read()).toMatchObject({ dentistId: marlow.id, dentist: null, helpers: [] });
});
