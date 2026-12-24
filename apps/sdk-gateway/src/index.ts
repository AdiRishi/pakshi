import type { Credentials, Json, ModuleBinding, ModuleCall, SiteCall } from "@repo/protocol";
import { dispatchSite, type SiteWorker } from "@repo/site-callbacks/dispatch";
import type { CallSite } from "@repo/site-callbacks/types";
import { WorkerEntrypoint } from "cloudflare:workers";

/** Which Runtime a Site Worker belongs to. The deployment sets this, so the site can't change it. */
export interface GatewayProps {
  readonly runtime: string;
  /** The Site Worker itself, so that the Runtime can call the code of the same release. */
  readonly site: string;
  /** The build and the deployment. */
  readonly release: string;
  /** The configuration that the site was built for. */
  readonly schema: string;
  readonly deployment: number;
}

interface Connection {
  readonly id: string;
  readonly label: string;
  readonly deployment: number;
  readonly site: CallSite;
}

interface Bindings {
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

export default class Gateway
  extends WorkerEntrypoint<Bindings, GatewayProps>
  implements ModuleBinding
{
  #connection() {
    const { runtime, site, release, schema, deployment } = this.ctx.props;
    const connection = {
      id: schema,
      label: release,
      deployment,
      site: (call: SiteCall) => dispatchSite(this.env.SITES, site).pakshi(call),
    };
    return { runtime: this.env.RUNTIMES.get(runtime), connection };
  }

  /** Says which Runtime answers, as a standalone one does, once it can run this site's release. */
  override async fetch(request: Request) {
    if (request.method !== "GET" || new URL(request.url).pathname !== "/ready")
      return new Response(null, { status: 404 });
    const { runtime, connection } = this.#connection();
    return new Response(`${await runtime.ready(connection.id)}:${this.ctx.props.runtime}`, {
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
