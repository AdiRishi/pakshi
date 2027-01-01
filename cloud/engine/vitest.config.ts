import { workerTests } from "@repo/testing/workers";

/** What `scripts/write-runtime.ts` writes, but short. */
const runtime = new Map([
  ["/version.txt", "1.0.0-own"],
  [
    "/about.json",
    JSON.stringify({
      accepts: { oldest: 1, newest: 2 },
      compatibility: { date: "2026-12-01", flags: [] },
      studio: [],
    }),
  ],
  ["/files.json", JSON.stringify({ code: "", studio: [] })],
]);

export default workerTests({
  main: "./src/worker.ts",
  miniflare: {
    outboundService: (request: Request) => {
      const { pathname } = new URL(request.url);
      if (pathname === "/turnstile/v0/siteverify")
        return Response.json({ success: true, hostname: "news.example", action: "comment" });
      if (pathname.endsWith("/workers/observability/telemetry/query")) {
        const failure = {
          timestamp: Date.now() - 1_000,
          source: { level: "error", what: "A handler failed", request: "77aa", error: "TypeError" },
          $metadata: { service: "try-walks", level: "error" },
          $workers: { dispatchNamespace: "sites" },
        };
        return Response.json({
          success: true,
          errors: [],
          result: { events: { events: [failure] } },
        });
      }
      if (request.method === "GET" && pathname.includes("/workers/dispatch/namespaces/"))
        return Response.json({ success: true, errors: [], result: { script: null } });
      throw new Error(`Unexpected Cloudflare request: ${request.method} ${pathname}`);
    },
    r2Buckets: ["BUILDS"],
    durableObjects: { USAGE: { className: "InstallationUsage", useSQLite: true } },
    kvNamespaces: ["DIRECTORY"],
    bindings: {
      ACCOUNT: "0123456789abcdef0123456789abcdef",
      TOKEN: "token",
      INSTALLATION: {
        prefix: "try",
        edge: "try-edge",
        sites: "sites",
        runtimes: "runtimes",
        siteCandidates: "site-candidates",
        previews: "previews",
        directory: "directory-id",
        builds: "try-builds",
        sitesDomain: "sites.example",
        domainsZone: null,
      },
    },
    serviceBindings: {
      ASSETS: (request: Request) => new Response(runtime.get(new URL(request.url).pathname)),
    },
  },
});
