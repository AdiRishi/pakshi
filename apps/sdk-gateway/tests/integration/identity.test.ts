import { createExecutionContext } from "cloudflare:test";
import { expect, it } from "vitest";

import Gateway, { type GatewayProps } from "../../src/index.ts";

const unprepared = "0".repeat(64);
const props: GatewayProps = {
  runtime: "walks-runtime-4",
  site: "walks-site-4",
  release: "a:4",
  schema: "b".repeat(64),
  deployment: 4,
};

/** A gateway whose Runtimes report what reached them. */
function gateway(bound: GatewayProps) {
  return new Gateway(Object.assign(createExecutionContext(), { props: bound }), {
    SITES: {
      get: (name) => ({ pakshi: async ({ handler }) => `${name} ran ${handler}` }),
    },
    RUNTIMES: {
      get: (name) => ({
        async ready(id) {
          if (id === unprepared) throw new Error("This release has not been prepared.");
          return "club-walks";
        },
        async managedInvoke({ site, ...connection }, { module, operation, input }) {
          const answer = await site({ handler: "hook:discount", input });
          return { name, connection, module, operation, answer };
        },
        managedRequest: async ({ id }, module, request, credentials) =>
          Response.json({
            name,
            id,
            module,
            guest: credentials?.guest ?? null,
            body: await request.text(),
          }),
      }),
    },
  });
}

it("passes calls and requests to the bound Runtime, release and site, whatever the input claims", async () => {
  const call = {
    module: "reservations",
    operation: "reserve",
    input: { runtime: "rides-runtime-1" },
  };
  expect(await gateway(props).invoke(call)).toEqual({
    name: "walks-runtime-4",
    connection: { id: props.schema, label: "a:4", deployment: 4 },
    module: "reservations",
    operation: "reserve",
    answer: "walks-site-4 ran hook:discount",
  });
  const request = new Request("https://runtime/upload", { method: "POST", body: "photo" });
  const response = await gateway(props).request("forms", request, { guest: "guest-1" });
  expect(await response.json()).toEqual({
    name: "walks-runtime-4",
    id: props.schema,
    module: "forms",
    guest: "guest-1",
    body: "photo",
  });
});

it("says which Runtime answers, once that can run the site's release", async () => {
  const ready = (bound: GatewayProps) => gateway(bound).fetch(new Request("https://runtime/ready"));
  expect(await (await ready(props)).text()).toBe("club-walks:walks-runtime-4");
  await expect(ready({ ...props, schema: unprepared })).rejects.toThrow("not been prepared");
});
