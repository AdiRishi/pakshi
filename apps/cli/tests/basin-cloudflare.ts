import { existsSync, readFileSync, writeFileSync } from "node:fs";

import * as Schema from "effect/Schema";

const object = Schema.decodeUnknownSync(Schema.JsonObject);
const bucket = "pakshi-host-club-visits";
const worker = "pakshi-host-club-reports";
const script = `/workers/scripts/${worker}`;
const catalog = `/r2-catalog/${bucket}`;
const stack = "/state/stacks/PakshiBasin/stages/main";
const details = {
  created_at: "2026-12-31T00:00:00Z",
  modified_at: "2026-12-31T00:00:00Z",
  version: 1,
  latest: 1,
};

const ok = (result: Schema.Json) =>
  Response.json({ success: true, result, errors: [], messages: [] });
const failure = (code: number, message: string, status = 404) =>
  Response.json({ success: false, errors: [{ code, message }], messages: [] }, { status });

export function basinCloudflare(scenario: string) {
  const world: {
    rows: Record<string, Schema.Json>;
    resources: Record<string, Record<string, Schema.Json>>;
  } = existsSync("cloud.json")
    ? JSON.parse(readFileSync("cloud.json", "utf8"))
    : { rows: {}, resources: {} };
  const { rows, resources } = world;
  process.on("exit", () => writeFileSync("cloud.json", JSON.stringify(world)));

  function created(kind: string, data: Schema.JsonObject) {
    if (resources[kind]) return failure(10000, "Duplicate create", 409);
    resources[kind] = data;
    return scenario === `interrupt-${kind}` ? failure(10000, "Response lost", 403) : ok(data);
  }

  return async (request: Request, path: string) => {
    const method = request.method;
    if (path === `${stack}/resources`) return Response.json(Object.keys(rows));
    if (path === `${stack}/replaced-resources`) return Response.json([]);
    if (path.startsWith(`${stack}/resources/`)) {
      const key = path.slice(stack.length + "/resources/".length);
      if (method === "PUT") rows[key] = object(await request.json());
      return Response.json(rows[key] ?? null);
    }
    if (path === `${stack}/output` && method === "PUT") return Response.json(await request.json());
    if (path === `/r2/buckets/${bucket}`)
      return resources.bucket
        ? ok(resources.bucket)
        : failure(10006, "The specified bucket does not exist.");
    if (path === "/r2/buckets" && method === "POST")
      return created("bucket", { name: bucket, location: "APAC", storageClass: "Standard" });
    if (path === `/r2/buckets/${bucket}/domains/custom`) return ok({ domains: [] });
    if (path === `/r2/buckets/${bucket}/domains/managed`)
      return ok({ enabled: false, domain: "fixture.r2.dev" });
    if (path === `/r2/buckets/${bucket}/cors`) return ok({ rules: [] });
    if (path === `/r2/buckets/${bucket}/lifecycle`)
      return ok({
        rules: [
          {
            id: "Default Multipart Abort Rule",
            enabled: true,
            conditions: {},
            abortMultipartUploadsTransition: { condition: { type: "Age", maxAge: 604800 } },
          },
        ],
      });
    if (path === catalog)
      return resources.catalog ? ok(resources.catalog) : failure(40401, "warehouse not found");
    if (path === `${catalog}/enable` && method === "POST")
      return created("catalog", {
        bucket,
        id: "catalog-id",
        name: `${"1".repeat(32)}_${bucket}`,
        status: "active",
      });
    if (path === `${catalog}/credential` && method === "POST") {
      if (object(await request.json()).token !== "writer")
        return failure(10000, "Wrong credential", 403);
      resources.catalog = { ...resources.catalog, credential_status: "present" };
      return ok(null);
    }
    if (path === `${catalog}/maintenance-configs` && method === "POST") {
      if (resources.catalog?.credential_status !== "present")
        return failure(10000, "Credential required", 403);
      const maintenance = object(await request.json());
      resources.catalog = { ...resources.catalog, maintenance_config: maintenance };
      return ok(maintenance);
    }
    for (const kind of ["stream", "sink", "pipeline"]) {
      const base = `/pipelines/v1/${kind}s`;
      const id = `${kind}-id`;
      const current = resources[kind];
      if (path === base && method === "GET")
        return Response.json({
          success: true,
          result: current ? [current] : [],
          errors: [],
          messages: [],
          result_info: {
            page: 1,
            total_pages: 1,
            per_page: 100,
            count: current ? 1 : 0,
            total_count: current ? 1 : 0,
          },
        });
      if (path === `${base}/${id}` && current && method === "GET") return ok(current);
      if (path === base && method === "POST") {
        const body = object(await request.json());
        if (kind === "sink") {
          const config = { ...object(body.config) };
          if (config.token !== "writer") return failure(10000, "Wrong sink token", 403);
          delete config.token;
          return created(kind, { ...details, ...body, id, config });
        }
        return created(kind, {
          ...details,
          ...body,
          id,
          ...(kind === "pipeline" && {
            outdated: false,
            status: "running",
            tables: [
              { type: "stream", id: "stream-id" },
              { type: "sink", id: "sink-id" },
            ],
          }),
        });
      }
      if (path === `${base}/${id}` && kind === "sink" && current && method === "PATCH") {
        if (object(object(await request.json()).config).token !== "writer")
          return failure(10000, "Wrong sink token", 403);
        resources.sink = { ...current, latest: 2, version: 2 };
        return ok(resources.sink);
      }
    }
    if (path === `${script}/settings`)
      return resources.worker ? ok(resources.worker) : failure(10007, "Worker not found");
    if (path === script && method === "PUT") {
      resources.worker = { id: worker, tag: "b".repeat(32) };
      return ok(resources.worker);
    }
    if (path === `${script}/deployments`)
      return ok({
        deployments: [{ id: "deployment", versions: [{ version_id: "version", percentage: 100 }] }],
      });
    return undefined;
  };
}
