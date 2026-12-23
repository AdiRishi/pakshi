import { createExecutionContext } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { expect, it } from "vitest";

import Gateway from "../../src/index.ts";

function gateway(props: { project: string; environment: string; runtime: string; nonce?: string }) {
  return new Gateway(Object.assign(createExecutionContext(), { props }), {
    ENVIRONMENT: "preview",
    RUNTIMES: {
      get(name) {
        return {
          async ready() {
            return name === "runtime-preview-walks" ? "walks-preview-run-42" : "other-run";
          },
          async contentList() {
            return { items: [], nextCursor: null };
          },
          async contentGet(collection, id, query) {
            return {
              id,
              collection,
              locale: query.locale ?? "en",
              revision: "public",
              data: { name },
            };
          },
          async contentPreview() {
            return null;
          },
          async guest() {
            return "guest";
          },
          async get() {
            return null;
          },
          async submit() {
            return { status: "forbidden" };
          },
        };
      },
    },
  });
}

const target = { project: "walks", environment: "preview", runtime: "runtime-preview-walks" };
const preview = { ...target, nonce: "a".repeat(64) };

it.each([
  ["a".repeat(64), "3f226bc842d691c8a040ae760b181e771f3ef104b3aea7dce2e0343a06533da1"],
  ["b".repeat(64), "fc6600aa2eb74deec005e1d6467888e96b2c6325dce1a48a971e65c41465b1a2"],
])("proves the bound Runtime's run ID with nonce %s", async (nonce, proof) => {
  const response = await gateway({ ...target, nonce }).fetch(
    new Request("https://runtime/ready", {
      headers: { "X-Runtime": "runtime-preview-other" },
    }),
  );
  expect(await response.text()).toBe(proof);
});

it.each([
  target,
  { ...preview, nonce: "A".repeat(64) },
  { ...preview, nonce: "a".repeat(63) },
  { ...preview, runtime: "runtime-preview-other" },
  { ...preview, runtime: "runtime-production-walks" },
  { ...preview, environment: "production", runtime: "runtime-production-walks" },
])("rejects inconsistent identity %o before issuing a guest", async (props) => {
  await expect(async () => gateway(props).guest()).rejects.toThrow("Invalid Runtime identity");
});

declare global {
  namespace Cloudflare {
    interface GlobalProps {
      mainModule: typeof import("../../src/index.ts");
    }
  }
}

it("rejects RPC from a binding without identity props", async () => {
  await expect(async () => await exports.default.guest()).rejects.toThrow(
    "Invalid Runtime identity",
  );
});

it("resolves content against the bound project and environment", async () => {
  const page = await gateway(preview).contentGet("walks", "harbour", { locale: "fr" });
  expect(page).toEqual({
    id: "harbour",
    collection: "walks",
    locale: "fr",
    revision: "public",
    data: { name: "runtime-preview-walks" },
  });
  await expect(async () =>
    gateway({ ...preview, project: "other" }).contentPreview("grant"),
  ).rejects.toThrow("Invalid Runtime identity");
});
