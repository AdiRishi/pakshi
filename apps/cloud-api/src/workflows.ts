import { runtimeName, type Route } from "@repo/domains";
import type { WorkflowBundle } from "@repo/release-format";
import { workflowCodeKey } from "@repo/workflow-protocol";

export interface WorkflowPublisher {
  readonly code: R2Bucket;
  readonly headers: Headers;
  runtime(name: string): { fetch(request: Request): Promise<Response> };
}

export async function selectWorkflows(
  publisher: WorkflowPublisher,
  route: Route,
  stage?: readonly WorkflowBundle[],
) {
  if (!route.workflows) return;
  const { code } = publisher;
  const environment = runtimeName(route);
  if (stage) {
    for (const { revision, bytes } of stage) {
      const key = workflowCodeKey({ environment, revision });
      await code.put(key, bytes, {
        sha256: revision,
        onlyIf: new Headers({ "If-None-Match": "*" }),
      });
    }
  }
  const operation = stage ? "verify" : "activate";
  const headers = new Headers(publisher.headers);
  headers.set("X-Pakshi-Workflow-Runtime", route.runtime);
  const result = await publisher.runtime(route.runtime).fetch(
    new Request("https://staff/workflow-catalogue/" + operation, {
      method: "POST",
      headers,
      body: JSON.stringify({
        deployment: route.deployment,
        active: route.workflows,
        release: route.schema,
      }),
    }),
  );
  if (result.status === 404)
    return new Response("Upgrade the Runtime to enable workflows.", { status: 409 });
  if (!result.ok || (await result.text()) !== String(route.deployment))
    return new Response("The Runtime could not confirm the selected workflows.", { status: 409 });
}
