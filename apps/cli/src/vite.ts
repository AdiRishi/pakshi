import { sitePlugins } from "@repo/local/vite";
import type { PluginOption } from "vite";

/**
 * Connects `src/site.ts` and `src/handlers` to TanStack Start, and builds the site's Worker. Put it
 * first in `plugins`. `vite dev` also runs Pakshi, with its data in `.pakshi` and Studio.
 *
 * ```ts
 * export default defineConfig({ plugins: [pakshi(), tanstackStart(), react()] });
 * ```
 *
 * In an app that has Cloudflare's own plugin already, this only adds. The app keeps its Worker, whose
 * handlers stand in `withPakshi` of `src/pakshi.gen.ts`.
 */
export function pakshi(): PluginOption {
  return sitePlugins(async (root, project) => {
    const { captureSource } = await import("./cloud/source/capture.ts");
    return captureSource(root, project);
  });
}
