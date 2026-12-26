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
    // Cloudflare's API, for an account that has nothing.
    outboundService: () => Response.json({ success: true, errors: [], result: { script: null } }),
    r2Buckets: ["BUILDS"],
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
        studioDomain: "studio.example",
        domainsZone: null,
      },
    },
    serviceBindings: {
      ASSETS: (request: Request) => new Response(runtime.get(new URL(request.url).pathname)),
    },
  },
});
