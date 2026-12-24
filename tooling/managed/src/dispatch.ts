import { registerWorkflow, uploadWorker, type CloudflareAuth } from "@repo/publish-worker";

interface Platform {
  name: string;
  /** Where the projects are, such as `*.sites.example`. */
  address: string;
  bucketName: string;
  workflowCode: string;
  sites: string;
  runtimes: string;
  ingresses: readonly string[];
}

interface Sources {
  dispatcher: string;
  gateway: string;
  workflowHost: string;
  ingress: string;
}

export function workflowHostName(host: string) {
  return host + "-workflows";
}

export function gatewayName(host: string) {
  return host + "-gateway";
}

export async function installDispatch(auth: CloudflareAuth, platform: Platform, sources: Sources) {
  const { name, bucketName, ingresses } = platform;
  const sites = { name: "SITES", type: "dispatch_namespace", namespace: platform.sites } as const;
  const runtimes = {
    name: "RUNTIMES",
    type: "dispatch_namespace",
    namespace: platform.runtimes,
  } as const;
  const routes = { name: "ROUTES", type: "r2_bucket", bucket_name: bucketName } as const;
  await uploadWorker(auth, {
    name: gatewayName(name),
    owner: name,
    source: sources.gateway,
    bindings: [sites, runtimes],
  });
  const host = workflowHostName(name);
  await uploadWorker(auth, {
    name: host,
    owner: name,
    source: sources.workflowHost,
    bindings: [
      runtimes,
      routes,
      { name: "LOADER", type: "worker_loader" },
      { name: "WORKFLOWS", type: "workflow", workflow_name: host, class_name: "DynamicWorkflow" },
      { name: "WORKFLOW_CODE", type: "r2_bucket", bucket_name: platform.workflowCode },
    ],
  });
  await registerWorkflow(auth, host);

  const dispatcher = `${name}-dispatch`;
  await uploadWorker(auth, {
    name: dispatcher,
    owner: name,
    source: sources.dispatcher,
    bindings: [{ name: "SITE_ADDRESS", type: "plain_text", text: platform.address }, routes, sites],
  });
  for (const ingress of ingresses) {
    await uploadWorker(auth, {
      name: ingress,
      owner: name,
      source: sources.ingress,
      workersDev: true,
      bindings: [{ name: "DISPATCHER", type: "service", service: dispatcher }],
    });
  }
}
