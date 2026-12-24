import { publishDomain } from "@repo/domains";

/** The domains that customers have connected to their projects. */
export function customDomains(db: D1Database, routes: Parameters<typeof publishDomain>[0]) {
  return {
    async list(project: string) {
      const { results } = await db
        .prepare("SELECT hostname FROM cloud_domain WHERE project = ? ORDER BY hostname")
        .bind(project)
        .all<{ hostname: string }>();
      return results.map(({ hostname }) => hostname);
    },
    /** Returns whether the project has the domain now. Another one keeps it until it lets go. */
    async claim(project: string, hostname: string) {
      const holder = await db
        .prepare(`INSERT INTO cloud_domain (hostname, project) VALUES (?, ?)
          ON CONFLICT (hostname) DO UPDATE SET project = cloud_domain.project RETURNING project`)
        .bind(hostname, project)
        .first<string>("project");
      if (holder !== project) return false;
      await publishDomain(routes, hostname, project);
      return true;
    },
    async release(project: string, hostname: string) {
      const ours = await db
        .prepare("SELECT 1 FROM cloud_domain WHERE hostname = ? AND project = ?")
        .bind(hostname, project)
        .first();
      if (!ours) return;
      // The other way round, a new holder's copy could be deleted.
      await publishDomain(routes, hostname, null);
      await db
        .prepare("DELETE FROM cloud_domain WHERE hostname = ? AND project = ?")
        .bind(hostname, project)
        .run();
    },
  };
}
