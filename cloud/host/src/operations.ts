import { hostnames, loadBuild } from "@repo/deploy";
import { cloudflareSource, inspectDeployment } from "@repo/recovery-kit";

import { cloudHost, type Installation } from "./host.ts";

/** What people do with a live project beside deploying it. */
export function projectOperations(cloud: Installation, project: string) {
  const host = cloudHost(cloud, project);
  const { auth, control } = cloud;
  const target = { accountId: auth.accountId, name: host.environment };
  const open = async () => host;
  let found: ReturnType<typeof host.findStorage> | undefined;
  /** A project keeps its database and bucket, and a backup asks for each file. */
  const storage = async () => {
    found ??= host.findStorage();
    try {
      const existing = await found;
      if (!existing) throw new Error("Deploy the project first.");
      return { ...auth, ...existing };
    } catch (error) {
      found = undefined;
      throw error;
    }
  };
  return {
    async inspect(reference?: string) {
      const { route } = await control.current(project);
      if (!route) throw new Error("Deploy the project first.");
      const build = await loadBuild(host, route.buildId);
      const report = await inspectDeployment({
        ...(await storage()),
        build,
        ...(reference !== undefined && { reference }),
      });
      return {
        identity: { host: "managed", project, deployment: route.deployment },
        buildId: route.buildId,
        ...report,
        mode: await host.mode(),
        staff: host.staff + "/",
      };
    },
    addresses: () => hostnames.addresses(target, open),
    attach: (hostname: string) => hostnames.attachHostname({ ...target, hostname }, open),
    main: (hostname: string) => hostnames.chooseMainHostname({ ...target, hostname }, open),
    detach: (hostname: string) => hostnames.detachHostname({ ...target, hostname }, open),
    /** Whether the site sends real email. */
    async mode() {
      return (await host.mode()) ?? "production";
    },
    /** Reads the project's data for a backup, which the CLI writes on the customer's machine. */
    source: async () => cloudflareSource(await storage()),
  };
}
