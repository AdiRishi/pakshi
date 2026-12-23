import { uploadWorker, type CloudflareAuth } from "@repo/publish-worker";

interface Namespaces {
  sites: string;
  runtimes: string;
}

interface Platform {
  name: string;
  bucketName: string;
  ticketBucketName: string;
  production: Namespaces;
  preview: Namespaces;
  ingresses: readonly string[];
}

interface Sources {
  dispatcher: string;
  gateway: string;
  outbound: string;
  ingress: string;
}

export async function installDispatch(auth: CloudflareAuth, platform: Platform, sources: Sources) {
  const { name, production, preview, bucketName, ingresses } = platform;
  const namespaces = new Set([
    production.runtimes,
    production.sites,
    preview.runtimes,
    preview.sites,
  ]);
  if (namespaces.size !== 4) {
    throw new Error(
      "Sites and Runtimes require separate production and preview dispatch namespaces.",
    );
  }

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
    await uploadWorker(auth, {
      name: workers[environment],
      owner: name,
      source: sources.gateway,
      bindings: [
        { name: "ENVIRONMENT", type: "plain_text", text: environment },
        environment === "preview"
          ? { name: "RUNTIMES", type: "dispatch_namespace", namespace: preview.runtimes, outbound }
          : { name: "RUNTIMES", type: "dispatch_namespace", namespace: production.runtimes },
      ],
    });
  }

  await uploadWorker(auth, {
    name: workers.dispatcher,
    owner: name,
    source: sources.dispatcher,
    bindings: [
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
