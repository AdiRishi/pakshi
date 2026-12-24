import { createExecutionContext } from "cloudflare:test";
import { expect, it } from "vitest";

import Gateway from "../../src/index.ts";

const site = "site-0123456789ab-1-cccccccccccccccccccccccccccccccc";
const upgraded = {
  runtime: "runtime-33f648e44a25e29633296dface0e5b961b1bdc8e",
  runtimeAttempt: "06f6fa0c-6ade-4636-8d48-536c9c9d8065",
};
const unprepared = "0".repeat(64);

const preview = {
  project: "walks",
  environment: "preview",
  runtime: "runtime-preview-walks",
  nonce: "a".repeat(64),
  schema: "b".repeat(64),
  deployment: 4,
  site,
};

/** A gateway whose Runtimes report what reached them. */
function gateway(props: Partial<typeof preview> & { runtimeAttempt?: string }) {
  return new Gateway(Object.assign(createExecutionContext(), { props }), {
    ENVIRONMENT: "preview",
    SITES: {
      get: (name) => ({ pakshi: async ({ handler }) => `${name} ran ${handler}` }),
    },
    RUNTIMES: {
      get: (name) => ({
        async ready(id) {
          if (id === unprepared) throw new Error("This release has not been prepared.");
          return name === preview.runtime || name === upgraded.runtime ? "walks-run" : "other-run";
        },
        async managedInvoke(connection, { module, operation, input }) {
          const { id, deployment, site } = connection;
          const answer = await site({ handler: "hook:discount", input });
          return { name, id, deployment, module, operation, answer };
        },
        managedRequest: async (connection, module, request, credentials) =>
          Response.json({
            name,
            id: connection.id,
            module,
            guest: credentials?.guest ?? null,
            body: await request.text(),
          }),
      }),
    },
  });
}

const call = {
  module: "reservations",
  operation: "reserve",
  input: { runtime: "runtime-production-walks" },
};
const ready = () => new Request("https://runtime/ready");
const proof = async (props: Parameters<typeof gateway>[0]) =>
  (await gateway(props).fetch(ready())).text();

it("passes calls and requests to the bound Runtime, release and site, whatever the input claims", async () => {
  expect(await gateway(preview).invoke(call)).toEqual({
    name: "runtime-preview-walks",
    id: preview.schema,
    deployment: 4,
    module: "reservations",
    operation: "reserve",
    answer: site + " ran hook:discount",
  });
  const request = new Request("https://runtime/upload", { method: "POST", body: "photo" });
  const response = await gateway(preview).request("forms", request, { guest: "guest-1" });
  expect(await response.json()).toEqual({
    name: "runtime-preview-walks",
    id: preview.schema,
    module: "forms",
    guest: "guest-1",
    body: "photo",
  });
});

it("proves the exact release, Runtime and Site Worker that answered", async () => {
  const live = await proof(preview);
  expect(live).toMatch(/^[a-f0-9]{64}$/u);
  expect(await proof(preview)).toBe(live);
  for (const change of [
    { nonce: "c".repeat(64) },
    { schema: "c".repeat(64) },
    { site: "site-0123456789ab-2-cccccccccccccccccccccccccccccccc" },
    upgraded,
  ])
    expect(await proof({ ...preview, ...change })).not.toBe(live);
  await expect(proof({ ...preview, schema: unprepared })).rejects.toThrow("not been prepared");
});

it.each([
  { ...preview, runtime: "runtime-preview-other" },
  { ...preview, environment: "production", runtime: "runtime-production-walks" },
  { ...preview, ...upgraded, project: "other" },
])("refuses a binding to a Runtime that is not its own (%o)", async (props) => {
  await expect(async () => gateway(props).invoke(call)).rejects.toThrow("Invalid Runtime identity");
  await expect(async () => gateway(props).request("forms", ready())).rejects.toThrow(
    "Invalid Runtime identity",
  );
});
