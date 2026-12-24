import {
  registerWorkflow,
  uploadWorker,
  type CloudflareAuth,
  type WorkerBinding,
} from "@repo/publish-worker";

interface Namespaces {
  sites: string;
  runtimes: string;
}

interface Platform {
  name: string;
  /** Where the projects are, such as `*.sites.example`. */
  address: string;
  bucketName: string;
  ticketBucketName: string;
  workflowCode: { production: string; preview: string };
  production: Namespaces;
  preview: Namespaces;
  ingresses: readonly string[];
}

interface Sources {
  dispatcher: string;
  gateway: string;
  workflowHost: string;
  outbound: string;
  ingress: string;
}

export function workflowHostName(host: string, environment: "production" | "preview") {
  return host + "-workflows-" + environment;
}

export async function installDispatch(auth: CloudflareAuth, platform: Platform, sources: Sources) {
  const { name, production, preview, bucketName, ingresses } = platform;
  const workers = {
    production: `${name}-gateway-production`,
    preview: `${name}-gateway-preview`,
    dispatcher: `${name}-dispatch`,
    outbound: `${name}-outbound`,
  };
  const outbound = { worker: { service: workers.outbound } };
  await uploadWorker(auth, {
    name: workers.outbound,
    owner: name,
    source: sources.outbound,
    bindings: [],
  });
  for (const environment of ["production", "preview"] as const) {
    const runtimes: WorkerBinding =
      environment === "preview"
        ? { name: "RUNTIMES", type: "dispatch_namespace", namespace: preview.runtimes, outbound }
        : { name: "RUNTIMES", type: "dispatch_namespace", namespace: production.runtimes };
    await uploadWorker(auth, {
      name: workers[environment],
      owner: name,
      source: sources.gateway,
      bindings: [
        runtimes,
        environment === "preview"
          ? { name: "SITES", type: "dispatch_namespace", namespace: preview.sites, outbound }
          : { name: "SITES", type: "dispatch_namespace", namespace: production.sites },
      ],
    });
    const host = workflowHostName(name, environment);
    await uploadWorker(auth, {
      name: host,
      owner: name,
      source: sources.workflowHost,
      bindings: [
        runtimes,
        { name: "ENVIRONMENT", type: "plain_text", text: environment },
        { name: "ROUTES", type: "r2_bucket", bucket_name: bucketName },
        { name: "LOADER", type: "worker_loader" },
        { name: "WORKFLOWS", type: "workflow", workflow_name: host, class_name: "DynamicWorkflow" },
        {
          name: "WORKFLOW_CODE",
          type: "r2_bucket",
          bucket_name: platform.workflowCode[environment],
        },
        { name: "LIMITS", type: "json", json: { cpuMs: 100, subRequests: 50 } },
      ],
    });
    await registerWorkflow(auth, host);
  }

  await uploadWorker(auth, {
    name: workers.dispatcher,
    owner: name,
    source: sources.dispatcher,
    bindings: [
      { name: "SITE_ADDRESS", type: "plain_text", text: platform.address },
      { name: "ROUTES", type: "r2_bucket", bucket_name: bucketName },
      { name: "DRAFT_PREVIEWS", type: "r2_bucket", bucket_name: platform.ticketBucketName },
      { name: "PRODUCTION", type: "dispatch_namespace", namespace: production.sites },
      {
        name: "PREVIEW",
        type: "dispatch_namespace",
        namespace: preview.sites,
        outbound,
      },
    ],
  });
  for (const ingress of ingresses) {
    await uploadWorker(auth, {
      name: ingress,
      owner: name,
      source: sources.ingress,
      workersDev: true,
      bindings: [{ name: "DISPATCHER", type: "service", service: workers.dispatcher }],
    });
  }
  return workers;
}
