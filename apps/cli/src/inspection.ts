import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export const features = ["accounts", "email", "payments", "search", "shop", "webhooks"] as const;

export const Inspection = Schema.Struct({
  framework: Schema.NullOr(
    Schema.Literals(["Astro", "TanStack Start", "Vite", "Wrangler", "Cloudflare Workers"]),
  ),
  site: Schema.NullOr(
    Schema.Struct({
      features: Schema.Array(Schema.Literals(features)),
      added: Schema.Array(Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]*$/u))),
      collections: Schema.Array(Schema.Literals(["content", "form", "records", "single"])),
    }),
  ),
});

export function inspect() {
  const entry = fileURLToPath(import.meta.resolve("#inspect"));
  const result = spawnSync(
    process.execPath,
    ["--permission", "--allow-fs-read=*", "--allow-addons", entry],
    {
      env: { NODE_ENV: "production" },
      timeout: 15_000,
      killSignal: "SIGKILL",
      stdio: ["ignore", "ignore", "ignore", "pipe"],
      encoding: "utf8",
    },
  );
  const answer = Schema.decodeOption(Schema.fromJsonString(Inspection))(result.output[3] ?? "");
  return Option.getOrNull(answer);
}
