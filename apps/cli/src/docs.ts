import { readFile } from "node:fs/promises";

import { ContentOptions } from "@repo/content-contract";
import { DataOptions } from "@repo/data-contract";
import { loadSiteConfig } from "@repo/site-config";
import { Argument, Command } from "effect/cli";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { version } from "../package.json";
import type { Guide } from "../scripts/build-guides.ts";

const decodeContent = Schema.decodeUnknownSync(ContentOptions);
const decodeData = Schema.decodeUnknownSync(DataOptions);

type Site = Awaited<ReturnType<typeof loadSiteConfig>>;

/** Modules a site can add. Each installs with `pnpm add @pakshi/<package>`. */
const available = [
  { id: "forms", packages: ["forms"], use: "Questions that staff can edit, with an inbox" },
  { id: "email", packages: ["email"], use: "Send email from your code" },
  { id: "auth", packages: ["auth", "email"], use: "Visitor accounts and sign-in" },
  { id: "content", packages: ["content"], use: "Entries that staff draft, preview and publish" },
  { id: "media", packages: ["media"], use: "A library for photos, PDFs, audio and other files" },
  { id: "payments", packages: ["payments", "orders"], use: "Sell items at a fixed price" },
  { id: "commerce", packages: ["payments", "orders", "commerce"], use: "A shop with stock" },
  {
    id: "access",
    packages: ["access", "customers", "subscriptions"],
    use: "Paid downloads and passes",
  },
] as const;

/** What this site already has, with the calls its code can make. */
function describe({ config }: Site) {
  const lines: string[] = [];
  const installed: string[] = [];
  for (const [name, module] of Object.entries(config.modules)) {
    if (module.id === "data") {
      const { collections } = decodeData(module.options);
      for (const [collection, { fields, actions = {} }] of Object.entries(collections)) {
        const buttons = Object.keys(actions);
        lines.push(
          `  site.data.${collection}  ${Object.keys(fields).join(", ")}` +
            (buttons.length ? `\n    Staff actions: ${buttons.join(", ")}` : ""),
        );
      }
      continue;
    }
    installed.push(`site.${name}`);
    if (module.id === "content") {
      const { collections } = decodeContent(module.options);
      for (const [collection, { fields }] of Object.entries(collections))
        lines.push(`  site.${name}.${collection}  ${Object.keys(fields).join(", ")} (published)`);
    }
  }
  return [
    "Records your code can read",
    ...(lines.length ? lines : ["  None yet."]),
    "",
    `Modules in this site: ${installed.join(", ") || "none"}`,
  ].join("\n");
}

function index(site: Site, guides: readonly Guide[]) {
  const ids = new Set(Object.values(site.config.modules).map(({ id }) => id));
  const missing = available.filter(({ id }) => !ids.has(id));
  const width = Math.max(...guides.map(({ topic }) => topic.length)) + 2;
  return [
    `Pakshi ${version}`,
    "",
    describe(site),
    ...(missing.length
      ? [
          "",
          "Not in this site yet",
          ...missing.map(
            ({ packages, use }) =>
              `  ${use}\n    pnpm add ${packages.map((name) => "@pakshi/" + name).join(" ")}`,
          ),
        ]
      : []),
    "",
    "Guides: pnpm exec pakshi docs <topic>",
    ...guides.map(({ topic, description }) => "  " + topic.padEnd(width) + description),
    "",
    "Start with: pnpm exec pakshi docs start",
  ].join("\n");
}

export const docs = Command.make(
  "docs",
  { topic: Argument.String("topic").pipe(Argument.optional) },
  ({ topic }) =>
    Effect.gen(function* () {
      const file = new URL("./guides.json", import.meta.url);
      const guides: readonly Guide[] = JSON.parse(
        yield* Effect.tryPromise(() => readFile(file, "utf8")),
      );
      if (Option.isNone(topic)) {
        const site = yield* Effect.tryPromise(() => loadSiteConfig());
        return yield* Console.log(index(site, guides));
      }
      const guide = guides.find((entry) => entry.topic === topic.value);
      if (!guide)
        return yield* Effect.tryPromise(async () => {
          throw new Error(
            `There is no guide called ${topic.value}. Choose ${guides.map((entry) => entry.topic).join(", ")}.`,
          );
        });
      yield* Console.log(`# ${guide.title}\n\n${guide.body}`);
    }),
).pipe(Command.withDescription("Show this site's records and modules, or a guide for one topic"));
