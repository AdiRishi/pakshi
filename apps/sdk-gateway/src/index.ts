import { gatewayPropsSchema, readinessProof, type Target } from "@repo/domains";
import type { Credentials, Json, ModuleBinding, ModuleCall, SiteCall } from "@repo/protocol";
import { dispatchSite, type SiteWorker } from "@repo/site-callbacks/dispatch";
import type { CallSite } from "@repo/site-callbacks/types";
import { WorkerEntrypoint } from "cloudflare:workers";

/** The verified release the Runtime should answer for. */
interface Connection {
  readonly id: string;
  readonly deployment: number;
  readonly site: CallSite;
}

interface Bindings {
  ENVIRONMENT: Target["environment"];
  SITES: { get(...args: Parameters<DispatchNamespace["get"]>): SiteWorker };
  RUNTIMES: {
    get(name: string): {
      ready(id: string): Promise<string>;
      managedInvoke(connection: Connection, call: ModuleCall): Promise<Json>;
      managedRequest(
        connection: Connection,
        module: string,
        request: Request,
        credentials?: Credentials,
      ): Promise<Response>;
    };
  };
}

export default class Gateway extends WorkerEntrypoint<Bindings> implements ModuleBinding {
  #connection() {
    const props = gatewayPropsSchema.safeParse(this.ctx.props);
    if (!props.success || props.data.environment !== this.env.ENVIRONMENT) {
      throw new Error("Invalid Runtime identity");
    }
    const { runtime, schema, deployment, site } = props.data;
    const connection = {
      id: schema,
      deployment,
      site: (call: SiteCall) => dispatchSite(this.env.SITES, site).pakshi(call),
    };
    return { ...props.data, runtime: this.env.RUNTIMES.get(runtime), connection };
  }

  override async fetch(request: Request) {
    if (request.method !== "GET" || new URL(request.url).pathname !== "/ready") {
      return new Response(null, { status: 404 });
    }
    const { runtime, ...identity } = this.#connection();
    const runId = await runtime.ready(identity.schema);
    return new Response(readinessProof({ ...identity, runId }), {
      headers: { "Cache-Control": "no-store" },
    });
  }

  invoke(call: ModuleCall) {
    const { runtime, connection } = this.#connection();
    return runtime.managedInvoke(connection, call);
  }

  request(module: string, request: Request, credentials?: Credentials) {
    const { runtime, connection } = this.#connection();
    return runtime.managedRequest(connection, module, request, credentials);
  }
}
