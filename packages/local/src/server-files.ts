import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import type { Plugin } from "vite";

import {
  isCode,
  isInstalled,
  isProjectCode,
  mayHaveSome,
  pathOf,
  readPageFile,
  shortName,
} from "./page-files.ts";
import { siteFile } from "./site-files.ts";

const move = "Move what the browser needs to another file, such as src/shared.ts.";

/**
 * Stops the build where a web worker would take server code to the browser. Vite builds a worker without
 * TanStack Start, and a query there would have no page around it that can call the server.
 */
export function noServerFilesInWorkers(): Plugin {
  let root = process.cwd();
  return {
    name: "pakshi:no-server-files-in-workers",
    enforce: "pre",
    configResolved(config) {
      ({ root } = config);
    },
    transform: {
      filter: {
        id: { include: isCode, exclude: isInstalled },
        code: [mayHaveSome, /\bcreateServerFn\b/u],
      },
      handler(code, id) {
        const isOnServer =
          /\bcreateServerFn\b/u.test(code) || readPageFile(root, id, code).functions.length > 0;
        if (isOnServer)
          this.error(
            `A web worker takes ${shortName(root, id)} to the browser, and that file has queries or actions. Call them in the page, and send the worker what they return. ${move}`,
          );
      },
    },
  };
}

/** Stops the build where a page asks for the text of a file for the server, or for its address. */
export function noServerFilesAsText(): Plugin {
  let root = process.cwd();
  const refusalFor = async (path: string) => {
    if (!isProjectCode(root, path)) return null;
    const code = await readFile(path, "utf8").catch(() => "");
    const isSite = path === join(root, siteFile);
    if (!isSite && !readPageFile(root, path, code).functions.length) return null;
    return `This would take the text of ${shortName(root, path)} to the browser, and that file is for the server. ${move}`;
  };
  return {
    name: "pakshi:no-server-files-as-text",
    enforce: "pre",
    applyToEnvironment: ({ name }) => name === "client",
    configResolved(config) {
      ({ root } = config);
    },
    load: {
      // Also what `import.meta.glob` makes of a `query`.
      filter: { id: /\.[cm]?[jt]sx?\?(?:.*&)?(?:raw|url|inline)\b/u },
      async handler(id) {
        const refusal = await refusalFor(pathOf(id));
        if (refusal !== null) this.error(refusal);
      },
    },
    transform: {
      filter: { id: { include: isCode, exclude: isInstalled }, code: /\bimport\.meta\.url\b/u },
      async handler(code, id) {
        const addresses = code.matchAll(
          /new URL\(\s*["'`](\.[^"'`]+)["'`]\s*,\s*import\.meta\.url/gu,
        );
        for (const [, address = ""] of addresses) {
          const refusal = await refusalFor(join(dirname(pathOf(id)), pathOf(address)));
          if (refusal !== null) this.error(refusal);
        }
      },
    },
  };
}
