import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";

import { loadAndParseConfig } from "@cloudflare/config";
import type { Json } from "@repo/definition/wire";

/** What Wrangler makes of its file, as far as Pakshi asks. */
interface WranglerConfig {
  readonly name?: string | undefined;
  readonly main?: string | undefined;
  readonly account_id?: string | undefined;
  readonly pages_build_output_dir?: string | undefined;
  readonly compatibility_date?: string;
  readonly compatibility_flags?: readonly string[];
  readonly dev: { readonly port?: number | undefined };
  readonly placement?: object | undefined;
  readonly services?: readonly {
    readonly binding: string;
    readonly service: string;
    readonly entrypoint?: string | undefined;
    readonly props?: { readonly [name: string]: Json } | undefined;
  }[];
  readonly workflows?: readonly { readonly binding: string; readonly class_name: string }[];
  readonly routes?: readonly (
    | string
    | { readonly pattern: string; readonly custom_domain?: boolean | undefined }
  )[];
  readonly assets?:
    | {
        readonly not_found_handling?: string | undefined;
        readonly run_worker_first?: boolean | readonly string[] | undefined;
      }
    | undefined;
}
interface Wrangler {
  readonly unstable_readConfig: (options: {
    readonly config?: string;
    readonly env?: string;
  }) => WranglerConfig;
}

/** The app's own Wrangler, and the program that it brings. `null` if it has none. */
export async function findWrangler(root: string) {
  const { resolve } = createRequire(join(root, "package.json"));
  let code: string;
  try {
    code = resolve("wrangler");
  } catch {
    return null;
  }
  // SAFETY: Wrangler exports this, and a version without it fails with its own name here.
  const { unstable_readConfig: readConfig } = (await import(
    /* @vite-ignore */ pathToFileURL(code).href
  )) as Wrangler;
  return { readConfig, program: join(resolve("wrangler/package.json"), "../bin/wrangler.js") };
}

/** A Worker as the app has set it up, whatever tool reads that. */
export interface AppWorker {
  /** The file that says it. */
  readonly file: string;
  readonly format: "cf" | "json" | "toml";
  readonly name: string;
  readonly account: string | null;
  /** The file of the Worker, or a module of its framework. `null` if nobody has named one. */
  readonly entry: string | null;
  readonly compatibilityDate: string | undefined;
  readonly flags: readonly string[];
  readonly isPages: boolean;
  readonly isPlaced: boolean;
  /** The binding PAKSHI. */
  readonly pakshi: {
    readonly service: string;
    readonly entrypoint: string | undefined;
    readonly isForSite: boolean;
  } | null;
  /** The names of all of its bindings that Pakshi needs. */
  readonly hasWorkflows: boolean;
  /** Where visitors open it, if it has a domain of its own. */
  readonly address: string | null;
  /** Its files stand in for what the Worker would answer to somebody who opens a page. */
  readonly hidesPakshi: boolean;
}

const hidesPakshi = (
  notFound: string | undefined,
  workerFirst: boolean | readonly string[] | undefined,
) =>
  notFound !== undefined &&
  notFound !== "none" &&
  workerFirst !== true &&
  !(Array.isArray(workerFirst) && workerFirst.some((one) => /^\/(?:pakshi\/)?\*$/u.test(one)));

/** The first whole address in a list of domains and routes. */
function addressIn(patterns: readonly string[]) {
  const host = patterns
    .map((pattern) => pattern.replace(/^https?:\/\//u, "").replace(/\/.*$/u, ""))
    .find((one) => one && !one.includes("*"));
  return host === undefined ? null : `https://${host}`;
}

const pathIn = (root: string, path: string) =>
  relative(root, join(root, relative(root, path))).replaceAll("\\", "/");

async function fromWrangler(root: string, file: string): Promise<AppWorker> {
  const wrangler = await findWrangler(root);
  if (!wrangler)
    throw new Error(
      `This app has ${file} and no Wrangler. Install its packages, or add Wrangler with \`npm install -D wrangler\`.`,
    );
  const config = wrangler.readConfig({ config: join(root, file) });
  const { main, services = [], workflows = [], routes = [], assets } = config;
  const pakshi = services.find(({ binding }) => binding === "PAKSHI");
  return {
    file,
    format: file.endsWith(".toml") ? "toml" : "json",
    name: config.name ?? "",
    account: config.account_id ?? null,
    entry: main === undefined ? null : pathIn(root, main),
    compatibilityDate: config.compatibility_date,
    flags: config.compatibility_flags ?? [],
    isPages: config.pages_build_output_dir !== undefined,
    isPlaced: config.placement !== undefined,
    pakshi: pakshi
      ? {
          service: pakshi.service,
          entrypoint: pakshi.entrypoint,
          isForSite: pakshi.props?.["door"] === "site",
        }
      : null,
    hasWorkflows: workflows.some(
      ({ binding, class_name: name }) => binding === "WORKFLOWS" && name === "Workflows",
    ),
    address: addressIn(routes.map((route) => (typeof route === "string" ? route : route.pattern))),
    hidesPakshi: hidesPakshi(assets?.not_found_handling, assets?.run_worker_first),
  };
}

async function fromCloudflareConfig(root: string, file: string): Promise<AppWorker> {
  const { config } = await loadAndParseConfig(join(root, file), {
    isPreview: false,
    mode: "production",
  });
  const { worker, accountId } = config;
  if (!worker) throw new Error(`${file} has no worker in it.`);
  const { name, entrypoint, compatibilityFlags = [], assets, domains = [], placement } = worker;
  const { PAKSHI: pakshi, WORKFLOWS: workflows } = worker.env ?? {};
  return {
    file,
    format: "cf",
    name,
    account: accountId ?? null,
    entry: entrypoint === undefined ? null : entrypoint.replace(/^\.\//u, ""),
    compatibilityDate: worker.compatibilityDate,
    flags: compatibilityFlags,
    isPages: false,
    isPlaced: placement !== undefined,
    pakshi:
      pakshi?.type === "worker"
        ? {
            service: pakshi.worker,
            entrypoint: pakshi.exportName,
            isForSite: pakshi.props?.["door"] === "site",
          }
        : null,
    hasWorkflows: workflows?.type === "workflow",
    address: addressIn(domains.map((one) => (typeof one === "string" ? one : one.hostname))),
    hidesPakshi: hidesPakshi(assets?.notFoundHandling, assets?.runWorkerFirst),
  };
}

const files = ["cloudflare.config.ts", "wrangler.jsonc", "wrangler.json", "wrangler.toml"] as const;

export const workerFile = (root: string) => files.find((one) => existsSync(join(root, one)));

const elsewhere =
  "Pakshi runs in apps on Cloudflare Workers only, and this folder has neither cloudflare.config.ts nor a file of Wrangler. Nothing was changed. If the app runs on Cloudflare, go to the folder with that file. An app on another host can't have Pakshi. A new website next to it can: `npm create pakshi`.";
const onPages =
  "This app runs on Cloudflare Pages, and Pakshi needs a Worker. Nothing was changed. Cloudflare describes how to move at https://developers.cloudflare.com/workers/static-assets/migration-guides/migrate-from-pages/.";
const withAlchemy =
  "This app describes its Worker in alchemy.run.ts, which `pakshi add` and `pakshi check` can't read yet. Nothing was changed.";

/** The Worker of the app in this folder. It refuses an app in which Pakshi can't run. */
export async function readApp(root: string): Promise<AppWorker> {
  const file = workerFile(root);
  if (file === undefined)
    throw new Error(existsSync(join(root, "alchemy.run.ts")) ? withAlchemy : elsewhere);
  const app = await (file === "cloudflare.config.ts" ? fromCloudflareConfig : fromWrangler)(
    root,
    file,
  );
  if (app.isPages) throw new Error(onPages);
  if (!app.name) throw new Error(`${file} gives the Worker no name. Write one, such as "my-app".`);
  return app;
}
