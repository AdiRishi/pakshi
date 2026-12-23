import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";

import type { Values } from "@pakshi/content";
import { z } from "zod";

import { seed } from "./seed.ts";

const ready = z.object({
  site: z.url(),
  staff: z.url({ protocol: /^http$/, hostname: /^127\.0\.0\.1$/ }),
  headerFile: z.string().min(1),
  inviteFile: z.string().min(1),
});
const decision = z.object({ id: z.string(), locale: z.string(), version: z.string() });
const saved = z.object({ status: z.literal("saved"), draft: decision });
const rejected = z.object({
  status: z.string(),
  errors: z.record(z.string(), z.string()).optional(),
});

function readReady(line: string) {
  if (!line.startsWith("{")) return;
  try {
    return ready.safeParse(JSON.parse(line)).data;
  } catch {
    // The development server also writes plain text to stdout.
    return;
  }
}

async function populate({ site, staff, headerFile }: z.infer<typeof ready>) {
  const header = await readFile(headerFile, "utf8");
  const authorization = header.replace(/^Authorization:\s*/iu, "").trim();

  async function request<T>(path: string, schema: z.ZodType<T>, body?: Values) {
    const response = await fetch(new URL(path, staff), {
      method: body ? "POST" : "GET",
      headers: { authorization, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      redirect: "error",
    });
    if (!response.ok) throw new Error(`Seeding ${path} failed (HTTP ${response.status}).`);
    const payload: unknown = await response.json();
    const result = schema.safeParse(payload);
    if (result.success) return result.data;
    const reason = rejected.safeParse(payload).data;
    throw new Error(
      `Cannot seed ${path}. ${reason ? JSON.stringify(reason) : "Unexpected response."}`,
    );
  }

  const { collections } = await request(
    "/content",
    z.object({
      collections: z.record(z.string(), z.object({ fields: z.record(z.string(), z.unknown()) })),
    }),
  );

  async function publish(collection: string, english: Values, french?: Values) {
    const definition = collections[collection];
    if (!definition) throw new Error(`Content collection ${collection} is missing.`);
    const params = new URLSearchParams();
    for (const field of Object.keys(definition.fields)) params.append("field", field);
    const path = "/content/" + encodeURIComponent(collection);
    async function write(input: Values) {
      const { draft } = await request(`${path}?${params}`, saved, input);
      const action = `${path}/${encodeURIComponent(draft.id)}/publish?${params}`;
      await request(action, saved, draft);
      return draft.id;
    }

    const id = await write({ locale: "en", data: english });
    if (french) {
      const translation = await request(`${path}/${encodeURIComponent(id)}?locale=fr`, decision);
      await write({ ...translation, data: { ...english, ...french } });
    }
    return id;
  }

  return seed(publish, site);
}

const cwd = resolve(import.meta.dirname, "..");
const store = join(cwd, "scripts/demo-store.json");
const cli = spawn(
  join(cwd, "node_modules/.bin/pakshi"),
  [
    "dev",
    "--fresh",
    "--owner",
    "owner@example.com",
    ...(existsSync(store) ? ["--seed-store", store] : []),
  ],
  {
    cwd,
    stdio: ["ignore", "pipe", "inherit"],
  },
);
const closed = once(cli, "close");
let stopping = false;
function stop() {
  stopping = true;
  cli.kill("SIGINT");
}

const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
for (const signal of signals) process.on(signal, stop);
try {
  const startup: string[] = [];
  let seeded = false;
  for await (const line of createInterface({ input: cli.stdout })) {
    if (seeded) {
      process.stdout.write(line + "\n");
      continue;
    }
    startup.push(line);
    const event = readReady(line);
    if (!event) continue;
    const instructions = await populate(event);
    seeded = true;
    process.stdout.write(`${startup.join("\n")}

Open the private invitation file above and follow its link.
Choose a name and a password of at least 12 characters for Studio.

${instructions}

Press Ctrl+C to stop and discard the demo data.
`);
  }
  const [code] = await closed;
  if (!stopping && !seeded)
    throw new Error(`pakshi dev exited before startup.\n${startup.join("\n")}`);
  if (!stopping && code !== 0) throw new Error("pakshi dev stopped unexpectedly.");
} catch (error) {
  if (!stopping) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
} finally {
  cli.kill("SIGINT");
  await closed;
  for (const signal of signals) process.off(signal, stop);
}
