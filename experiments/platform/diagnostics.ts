type Deployment = {
  environment: string
  script: string
  version: string
  release: string
}

type Invocation = {
  dataset: string
  $metadata: { service: string; requestId: string }
  $workers: { scriptVersion?: { id: string }; outcome: string }
}

export function inspectInvocation(
  environment: string,
  deployments: readonly Deployment[],
  event: Invocation,
) {
  if (event.dataset !== "cloudflare-workers") return null
  const version = event.$workers.scriptVersion?.id
  if (!version) return null
  const owners = deployments.filter(
    (entry) =>
      entry.script === event.$metadata.service && entry.version === version,
  )
  if (owners.length !== 1 || owners[0].environment !== environment) return null
  return {
    release: owners[0].release,
    requestId: event.$metadata.requestId,
    outcome: event.$workers.outcome,
  }
}
