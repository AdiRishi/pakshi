import type { SiteDefinition } from "@repo/definition";
import { checkProviders } from "@repo/definition/check";
import type { Alias } from "vite";

import { bundleWorker, siteWorker } from "./added-modules.ts";

/** Vite's site can reach the internet. Run calculator checks and quotes in an offline copy. */
const code = `
${siteWorker("{}")}
export default { fetch: (request, env, ctx) => worker.fetch(request, env, ctx.props) };
`;

export async function localTax(
  root: string,
  definition: SiteDefinition,
  secrets: ReadonlyMap<string, string> | null,
  alias: readonly Alias[] | undefined,
) {
  const providers = definition.shop?.taxProviders;
  if (!providers || !Object.keys(providers).length || !secrets) return;
  const [problem] = checkProviders(definition);
  if (problem) throw new Error(problem);
  const names = new Set(
    Object.values(providers).flatMap((provider) => Object.keys(provider.secrets)),
  );
  const settings = Object.fromEntries([...secrets].filter(([name]) => names.has(name)));
  const worker = await bundleWorker(root, code, [
    {
      name: "pakshi:local-tax",
      config: () => ({ mode: "development", resolve: { alias: alias ?? [] } }),
      resolveId: (id) =>
        id.startsWith("node:") || id.startsWith("cloudflare:") ? { id, external: true } : null,
    },
  ]);
  return { settings, code: worker.code };
}

export type LocalTax = Awaited<ReturnType<typeof localTax>>;
