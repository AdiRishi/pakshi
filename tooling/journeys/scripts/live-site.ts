import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

async function edit(file: string, changes: readonly (readonly [RegExp, string])[]) {
  let source = await readFile(file, "utf8");
  for (const [before, after] of changes) {
    assert.match(source, before);
    source = source.replace(before, after);
  }
  await writeFile(file, source);
}

/** Lets the check call modules as the site's own pages do. */
export async function addCheckRoute(site: string) {
  await edit(join(site, "src/worker.ts"), [
    [
      /    const site = createClient/u,
      `    const [, check, module = "", operation = "", ...rest] = pathname.split("/");
    if (check === "check") {
      const guest = request.headers.get("X-Guest") ?? undefined;
      const credentials = { guest, address: "192.0.2.1" };
      if (operation === "upload") {
        const url = new URL("https://runtime/upload/" + rest.join("/"));
        url.search = new URL(request.url).search;
        return PAKSHI.request(module, new Request(url, request), credentials);
      }
      const input = JSON.parse(await request.text());
      return Response.json(await PAKSHI.invoke({ module, operation, input, credentials }));
    }

    const site = createClient`,
    ],
  ]);
}

const vault = `import { Database, defineJob, defineModule, Environment, handleJob, JobRefused, Jobs, operation, Secrets, staffOperation } from "@pakshi/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const Book = defineJob("book", Schema.Null);
const Token = Schema.String.check(Schema.isPattern(/^key-/u));

export default defineModule({
  name: "vault",
  options: Schema.Struct({}),
  permissions: { manage: { label: "Manage the vault" } },
  migrations: [["CREATE TABLE vault_visits (id TEXT PRIMARY KEY) STRICT"]],
  make: Effect.fnUntraced(function* () {
    const { mode, siteOrigin } = yield* Environment;
    const jobs = yield* Jobs;
    yield* Database;
    const token = mode === "simulated"
      ? "test"
      : yield* (yield* Secrets).get("TOKEN", Token, "a token that starts with key-");
    return {
      site: { read: operation(Schema.Null, Schema.String, () => Effect.succeed(token)) },
      staff: {
        address: staffOperation({
          permission: "manage", input: Schema.Null, output: Schema.String,
          run: () => Effect.succeed(siteOrigin),
        }),
        book: staffOperation({
          permission: "manage", input: Schema.Null, output: Schema.Null,
          run: () => Effect.as(jobs.send(Book, null), null),
        }),
      },
      jobs: [handleJob(Book, () => Effect.fail(new JobRefused({ message: "The vault is closed." })))],
    };
  }),
});
`;

const review = `import { defineWorkflow } from "pakshi/workflow";
import { z } from "zod";

import site from "../../pakshi.config.js";

export default defineWorkflow({
  site,
  input: z.strictObject({}),
  async run({ step, site }) {
    await step.waitForEvent("Wait for approval", { type: "approval", timeout: "1 day" });
    return step.do("Read the token", () => site.vault.read());
  },
});
`;

/** Adds a collection, a form with a file, photos, schedules, a workflow and a module with a setting. */
export async function extendSite(site: string) {
  await edit(join(site, "pakshi.config.ts"), [
    [
      /import \{ defineSite \} from "pakshi";/u,
      `import { forms } from "@pakshi/forms";
import { media } from "@pakshi/media";
import { boolean, collection, defineSite, defineSiteModule, schedule, text, workflow } from "pakshi";`,
    ],
    [
      /collections: \{ services \},/u,
      `collections: {
    services,
    notes: collection({ label: "Notes", fields: { manual: boolean() } }),
    seats: collection({
      label: "Seats",
      fields: { seat: text({ required: true }) },
      unique: [["seat"]],
    }),
  },
  workflows: { review: workflow<Record<string, never>, { approval: boolean }>() },`,
    ],
    [
      /modules: \{/u,
      `modules: {
    media: media(),
    vault: defineSiteModule({
      id: "vault", runtime: "./src/vault.js", options: {},
      client: (connection) => ({ read: () => connection.invoke<string>("read", null) }),
    }),
    forms: forms({
      definitions: {
        contact: {
          controls: ["text", "file"],
          required: {},
          initialQuestions: [
            { id: "message", control: "text", label: "Message" },
            { id: "photo", control: "file", label: "Photo", accept: ["image/png"], maxBytes: 1_000_000 },
          ],
        },
      },
    }),`,
    ],
    [
      /\n\}\);\s*$/u,
      `
}, [
  schedule({
    name: "take-note", cron: "* * * * *", timeZone: "Europe/London",
    run: async ({ site, manual }) => { await site.data.notes.create({ manual }); },
  }),
  schedule({
    name: "count-stock", cron: "0 9 * * MON", timeZone: "Europe/London",
    run: async () => { throw new Error("The shelves are empty."); },
  }),
]);
`,
    ],
  ]);
  await edit(join(site, "src/collections/services.ts"), [
    [/import \{/u, "import { media,"],
    [/fields: \{/u, 'fields: {\n    photo: media({ label: "Photo" }),'],
  ]);
  await writeFile(join(site, "src/vault.js"), vault);
  await mkdir(join(site, "src/workflows"), { recursive: true });
  await writeFile(join(site, "src/workflows/review.ts"), review);
  await edit(join(site, "src/worker.ts"), [
    [
      /import \{ createClient, type RuntimeBinding \} from "pakshi\/server";/u,
      'import { createClient, runSiteCall, type RuntimeBinding, type SiteCall } from "pakshi/server";',
    ],
    [
      /  override async fetch\(request: Request\) \{/u,
      `  pakshi(call: SiteCall) {
    return runSiteCall(config, this.env, call);
  }

  override async fetch(request: Request) {`,
    ],
    [
      /    if \(pathname === "\/__pakshi\/preview"\)/u,
      `    if (pathname.startsWith("/photo/"))
      return site.media.read(pathname.slice("/photo/".length), "small", request);
    if (pathname === "/__pakshi/preview")`,
    ],
  ]);
}
