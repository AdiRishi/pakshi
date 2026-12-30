import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

import { type Alias, type ConfigEnv, loadConfigFromFile, type UserConfig } from "vite";

import { checkApp } from "../describe.ts";
import { hasOwnCloudflare, hasTanStack, pluginsIn } from "../installed-plugins.ts";
import { hasSiteFile, siteFile } from "../site-files.ts";
import type { Problem } from "./find-problems.ts";
import { type AppWorker, workerFile } from "./read-app.ts";

const astroFiles = ["mjs", "ts", "js", "mts"].map((end) => `astro.config.${end}`);
const viteFiles = ["js", "mjs", "ts", "cjs", "mts", "cts"].map((end) => `vite.config.${end}`);

const frameworkFile = (root: string) =>
  [...astroFiles, ...viteFiles].find((name) => existsSync(join(root, name)));

type FrameworkConfig = UserConfig & {
  readonly vite?: UserConfig;
  readonly adapter?: { readonly name: string };
};

// Resolving the entire build would run configResolved and overwrite src/pakshi.gen.ts.
async function framework(root: string, file: string, env: ConfigEnv, loader?: "runner") {
  const problems: Problem[] = [];
  const loaded = await loadConfigFromFile(env, join(root, file), root, "silent", undefined, loader);
  const config: FrameworkConfig = loaded?.config ?? {};
  const astro = file.startsWith("astro.");
  const vite = astro ? (config.vite ?? {}) : config;
  const plugins = pluginsIn(await Array.fromAsync(vite.plugins ?? [])).filter(({ apply }) =>
    typeof apply === "function" ? apply(vite, env) : !apply || apply === env.command,
  );
  if (resolve(root, vite.root ?? ".") !== root || /^\/./u.test(config.base ?? vite.base ?? ""))
    problems.push({
      file,
      says: "Pakshi needs the app at the root of its address and src/site.ts under the project root. Check root and base.",
      change: null,
    });
  const phase = env.command === "build" ? "the production build" : "development";
  const hasPakshi = plugins.some(({ name, configResolved }) => name === "pakshi" && configResolved);
  if (!hasPakshi) {
    const imported = 'import { pakshi } from "pakshi/vite";';
    problems.push({
      file,
      says: `Enable the Pakshi plugin in Vite for ${phase}.`,
      change: astro
        ? `${imported}\n\n// in defineConfig\nvite: { plugins: [pakshi()] },`
        : `${imported}\n\n// first in plugins\nplugins: [pakshi(), ...],`,
    });
  }
  // The standalone plugin supplies Cloudflare itself and would replace the app's Worker.
  const standalone = plugins.some(({ name }) => name === "pakshi:describe");
  const cloudflare = astro
    ? config.adapter?.name === "@astrojs/cloudflare"
    : !standalone &&
      hasOwnCloudflare(
        plugins.filter((plugin) => plugin.config),
        new Set(),
      );
  if (!cloudflare)
    problems.push({
      file,
      says: `Keep the app's own Cloudflare integration enabled for ${phase} so it uses its own Worker.`,
      change: astro
        ? 'import cloudflare from "@astrojs/cloudflare";\n\n// in defineConfig\nadapter: cloudflare(),'
        : 'import { cloudflare } from "@cloudflare/vite-plugin";\n\n// alongside pakshi() in plugins\ncloudflare(),',
    });
  const alias = vite.resolve?.alias ?? [];
  return {
    problems,
    usesWorkerPlugin: astro || hasPakshi || cloudflare,
    alias: Array.isArray(alias)
      ? alias
      : Object.entries(alias).map(([find, replacement]) => ({ find, replacement })),
    hasRoutes: hasTanStack({ plugins }),
  };
}

/** Use Vite's runner so discovering the production plugins needs no temporary config file. */
export async function inspectFramework(root: string) {
  const file = frameworkFile(root);
  if (file) {
    const build = await framework(root, file, { command: "build", mode: "production" }, "runner");
    if (file.startsWith("astro.")) return { name: "Astro", alias: build.alias } as const;
    if (build.hasRoutes) return { name: "TanStack Start", alias: build.alias } as const;
    if (build.usesWorkerPlugin) return { name: "Vite", alias: build.alias } as const;
  }
  const worker = workerFile(root);
  if (!worker) return null;
  return {
    name: worker.startsWith("wrangler.") ? "Wrangler" : "Cloudflare Workers",
    alias: [],
  } as const;
}

interface AppBuild {
  readonly mode: "vite" | "astro" | "wrangler" | "external";
  readonly alias: readonly Alias[];
  readonly howToStart: string;
  readonly problems: Problem[];
}

export async function checkBuild(root: string, worker: AppWorker): Promise<AppBuild> {
  const problems: Problem[] = [];
  const file = frameworkFile(root);
  let mode: AppBuild["mode"] = worker.format === "cf" ? "external" : "wrangler";
  let build;
  if (file) {
    mode = file.startsWith("astro.") ? "astro" : "vite";
    try {
      const production = await framework(root, file, { command: "build", mode: "production" });
      const development = await framework(root, file, { command: "serve", mode: "development" });
      // Wrangler can serve the Worker while Vite only builds browser assets.
      if (worker.format !== "cf" && !production.usesWorkerPlugin && !development.usesWorkerPlugin)
        mode = "wrangler";
      else {
        build = production;
        problems.push(...(production.problems.length ? production.problems : development.problems));
      }
    } catch (error) {
      problems.push({
        file,
        says: `Can't load the app's configuration. ${error instanceof Error ? error.message : String(error)}`,
        change: null,
      });
    }
  }

  if (!hasSiteFile(root))
    problems.push({
      file: siteFile,
      says: "The Worker needs a site definition. Run Pakshi's setup in this folder.",
      change: "npx pakshi add",
    });
  else {
    try {
      await checkApp(build?.alias ?? [], {
        root,
        hasRoutes: build?.hasRoutes ?? false,
        warn: () => {},
      });
    } catch (error) {
      problems.push({
        file: siteFile,
        says: `Can't load the site definition. ${error instanceof Error ? error.message : String(error)}`,
        change: null,
      });
    }
  }

  const regenerate = "Make sure your build runs `npx pakshi generate` before bundling the Worker.";
  const howToStart =
    mode === "wrangler"
      ? `${regenerate} Start the app and Studio together with \`npx pakshi dev\`.`
      : mode === "external"
        ? `${regenerate} Start the Worker and its Runtime with your own tools.`
        : "Start the app as usual. The terminal shows Studio's address.";
  return { problems, alias: build?.alias ?? [], mode, howToStart };
}
